import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:nasqo_pro_erp/hybrid/bounded_snapshot_spool.dart';
import 'native_snapshot_memory_profile.dart' show fixture, peakRssKiB;

// The existing synthetic ledger fixture is used unchanged. A separate inventory
// collection contains the same number of rows, including explicit missing vs zero
// values, mixed currency identities and deterministic unverified markers.
// This is a serializer microbenchmark, NOT a real SQLite or physical-device oracle.
Future<void> main(List<String> args) async {
  if (args.length != 3 ||
      !{'legacy','original','candidate'}.contains(args[0])) {
    throw ArgumentError('mode rows unverifiedPercent');
  }
  final mode = args[0];
  final rows = int.parse(args[1]);
  final percent = int.parse(args[2]);
  if (!{10000,50000,100000}.contains(rows) || !{0,5}.contains(percent)) {
    throw ArgumentError('unsupported scenario');
  }
  final initRss=peakRssKiB();
  final fixtureWatch=Stopwatch()..start();
  final source=fixture(rows);
  source['inventory'] = [
    for(var i=0;i<rows;i++)
      <String,dynamic>{
        'id':'ITEM-$i','warehouseId':'WH-${i%3}',
        'currencyCode':i.isEven?'YER':'USD','name':'صنف $i',
        'unit':'حبة','quantity':i%101,'avgCost':1.2345,
        'quantityUnverified':percent==5 && i%20==0,
        'costUnverified':percent==5 && i%20==0,
        'approvedStockValue':percent==5 && i%20==0?null:(i%101)*123,
        'defaultPurchasePrice': i%7==0?null:i%11==0?0:2500,
        'sellingPrice':3500,
      },
  ];
  fixtureWatch.stop();
  final fixtureRss=peakRssKiB();
  late int bytes;
  late String digest;
  var writerPeak=0, readUs=0;
  late int createUs, createRss, endRss;
  if(mode=='legacy'){
    final watch=Stopwatch()..start();
    final encoded=Uint8List.fromList(utf8.encode(jsonEncode(source)));
    digest=sha256.convert(encoded).toString();
    bytes=encoded.length;
    watch.stop();createUs=watch.elapsedMicroseconds;
    createRss=peakRssKiB();endRss=createRss;
  }else{
    final dir=await Directory.systemTemp.createTemp('nasqo-v61-spool-');
    BoundedSnapshotSpool? spool;
    try{
      final watch=Stopwatch()..start();
      final built=await BoundedSnapshotSpool.create(source,privateDirectory:dir);
      spool=built;
      watch.stop();createUs=watch.elapsedMicroseconds;
      createRss=peakRssKiB();
      bytes=built.totalBytes;digest=built.sha256Digest;writerPeak=built.peakWriterBytes;
      if(bytes<=0 || writerPeak<=0 || writerPeak>BoundedSnapshotSpool.maxWriterBytes ||
          (await built.file.stat()).size!=bytes) throw StateError('invalid spool');
      Digest? readDigest;
      final hasher=sha256.startChunkedConversion(
        ChunkedConversionSink<Digest>.withCallback((values)=>readDigest=values.single));
      final readWatch=Stopwatch()..start();
      for(var offset=0;offset<bytes;offset+=256*1024){
        hasher.add(await built.read(offset,min(256*1024,bytes-offset)));
      }
      hasher.close();readWatch.stop();readUs=readWatch.elapsedMicroseconds;
      if(readDigest.toString()!=digest) throw StateError('read digest mismatch');
      endRss=peakRssKiB();
    }finally{
      await spool?.dispose();
      if((await dir.list().toList()).isNotEmpty) throw StateError('orphan spool file');
      await dir.delete();
    }
  }
  stdout.writeln(jsonEncode({
    'mode':mode,'rowsPerCollection':rows,'ledgerRows':rows,'inventoryRows':rows,
    'unverifiedPercent':percent,'unverifiedInventoryRows':rows*percent~/100,
    'bytes':bytes,'sha256':digest,'writerPeakBytes':writerPeak,
    'fixtureUs':fixtureWatch.elapsedMicroseconds,'createUs':createUs,
    'readUs':readUs,'rssInitialKiB':initRss,'rssAfterFixtureKiB':fixtureRss,
    'rssAfterCreateKiB':createRss,'rssAfterReadKiB':endRss,
    'scope':'DART_AOT_HOST_SERIALIZATION_ONLY',
  }));
}
