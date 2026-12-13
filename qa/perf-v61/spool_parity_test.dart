import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/bounded_snapshot_spool.dart';

void main(){
  test('batch boundaries preserve exact Unicode, null, zero, numbers and insertion order',()async{
    final dir=await Directory.systemTemp.createTemp('v61-batch-parity-');
    try{
      final source=<String,dynamic>{
        'a':'',
        'keys': {
          'ع😀': (List.filled(4095,'ش').join()+'😀\n"\\')*7,
          'controls': String.fromCharCodes([0,1,8,9,10,12,13,31,0x2028,0x2029]),
          'surrogates': String.fromCharCodes([0xd800,0x20,0xdc00]),
        },
        'rows':[
          for(var i=0;i<3000;i++){'id':'R-$i','zero':0,'unknown':null,
            'currency':i.isEven?'YER':'USD','rate':0.000125,'minor':123456789,
            'name':'العربية 😀 \n"\\','list':[false,true,-0.0,1.23456789]}
        ],
      };
      final expected=utf8.encode(jsonEncode(source));
      final spool=await BoundedSnapshotSpool.create(source,privateDirectory:dir,
        maxAllowedBytes:expected.length);
      try{
        expect(await spool.file.readAsBytes(),orderedEquals(expected));
        expect(spool.totalBytes,expected.length);
        expect(spool.sha256Digest,sha256.convert(expected).toString());
        expect(spool.peakWriterBytes,lessThanOrEqualTo(64*1024));
      }finally{await spool.dispose();}
      await expectLater(BoundedSnapshotSpool.create(source,privateDirectory:dir,
        maxAllowedBytes:expected.length-1),throwsA(isA<FormatException>()));
      expect(await dir.list().toList(),isEmpty);
    }finally{await dir.delete(recursive:true);}
  });
  test('nonfinite numeric serialization rejects and cleans partial file',()async{
    final dir=await Directory.systemTemp.createTemp('v61-batch-reject-');
    try{
      for(final value in [double.nan,double.infinity,double.negativeInfinity]){
        await expectLater(BoundedSnapshotSpool.create({'amount':value},
          privateDirectory:dir),throwsA(isA<JsonUnsupportedObjectError>()));
        expect(await dir.list().toList(),isEmpty);
      }
    }finally{await dir.delete(recursive:true);}
  });
}
