import 'dart:convert';
import 'dart:io';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/local_document_output.dart';

void main(){
  TestWidgetsFlutterBinding.ensureInitialized();
  test('document output transfers exact bytes, rejects invalid chunks and removes temporary files',()async{
    final dir=await Directory.systemTemp.createTemp('nasqo-output-');
    final bytes=utf8.encode('%PDF-1.4\nsynthetic fixture');
    var calls=0;
    bool accept=true;
    final service=LocalDocumentOutput(cachePath:()async=>dir.path,destination:(file,name,mime,mode)async{
      calls++;
      expect(name,'invoice.pdf');expect(mime,'application/pdf');
      expect(await file.readAsBytes(),orderedEquals(bytes));
      return accept;
    });
    Future<Map<String,dynamic>> invoke(String action,Map<String,dynamic> payload)=>
      service.handle(action,{'workspaceId':'local-erp-workspace',...payload});
    Future<String> begin({String name='invoice.pdf',int? size,String mode='save'})async=>
      (await invoke('beginDocumentExport',{'fileName':name,'mimeType':'application/pdf','mode':mode,'sizeBytes':size??bytes.length}))['exportId'] as String;
    try{
      await expectLater(begin(name:'../invoice.pdf'),throwsArgumentError);
      await expectLater(begin(size:LocalDocumentOutput.maxBytes+1),throwsArgumentError);
      final id=await begin();
      await expectLater(begin(),throwsStateError);
      await expectLater(invoke('appendDocumentExport',{'exportId':id,'offset':1,'base64':base64Encode(bytes)}),throwsArgumentError);
      await expectLater(invoke('finishDocumentExport',{'exportId':id}),throwsStateError);
      final first=await invoke('appendDocumentExport',{'exportId':id,'offset':0,'base64':base64Encode(bytes.take(7).toList())});
      expect(first['received'],7);
      await expectLater(invoke('appendDocumentExport',{'exportId':id,'offset':0,'base64':base64Encode(bytes)}),throwsArgumentError);
      await invoke('appendDocumentExport',{'exportId':id,'offset':7,'base64':base64Encode(bytes.skip(7).toList())});
      expect((await invoke('finishDocumentExport',{'exportId':id}))['completed'],true);
      expect(calls,1);
      final second=await begin(mode:'share');
      accept=false;
      await invoke('appendDocumentExport',{'exportId':second,'offset':0,'base64':base64Encode(bytes)});
      expect((await invoke('finishDocumentExport',{'exportId':second}))['completed'],false);
      expect(calls,2);
      final bad=await begin(size:3);
      await invoke('appendDocumentExport',{'exportId':bad,'offset':0,'base64':base64Encode([1,2,3])});
      await expectLater(invoke('finishDocumentExport',{'exportId':bad}),throwsFormatException);
      expect(calls,2);
      final aborted=await begin();
      await invoke('abortDocumentExport',{'exportId':aborted});
      expect(await Directory('${dir.path}/nasqo-document-export').list().toList(),isEmpty);
    }finally{await service.dispose();await dir.delete(recursive:true);}
  });
  test('XLSX and PDF print use bounded native output with truthful cancellation',()async{
    final dir=await Directory.systemTemp.createTemp('nasqo-formats-');
    final observed=<String>[];
    final service=LocalDocumentOutput(cachePath:()async=>dir.path,destination:(file,name,mime,mode)async{observed.add('$name|$mime|$mode');expect(await file.length(),greaterThan(0));return false;});
    try{
      for(final spec in [
        ['synthetic.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','share',<int>[80,75,3,4,1,2,3]],
        ['synthetic.pdf','application/pdf','print',utf8.encode('%PDF-1.4 synthetic')],
      ]){
        final bytes=spec[3] as List<int>;
        final payload={'workspaceId':'local-erp-workspace','fileName':spec[0],'mimeType':spec[1],'mode':spec[2],'sizeBytes':bytes.length};
        final id=(await service.handle('beginDocumentExport',payload))['exportId'];
        await service.handle('appendDocumentExport',{'workspaceId':'local-erp-workspace','exportId':id,'offset':0,'base64':base64Encode(bytes)});
        expect((await service.handle('finishDocumentExport',{'workspaceId':'local-erp-workspace','exportId':id}))['completed'],false);
      }
      expect(observed,hasLength(2));expect(observed.last,endsWith('|print'));
      await expectLater(service.handle('beginDocumentExport',{'workspaceId':'local-erp-workspace','fileName':'invalid.xlsx','mimeType':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','mode':'print','sizeBytes':7}),throwsArgumentError);
    }finally{await service.dispose();await dir.delete(recursive:true);}
  });

  test('native handoff errors stay errors and release the staging session', () async {
    final dir = await Directory.systemTemp.createTemp('nasqo-native-error-');
    const channel = MethodChannel('nasqo/document_output');
    final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    final bytes = utf8.encode('%PDF-1.4\nsynthetic handoff fixture');
    final calls = <String>[];
    final service = LocalDocumentOutput(cachePath: () async => dir.path);

    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      final args = Map<String, dynamic>.from(call.arguments as Map);
      expect(args['fileName'], 'تقرير.pdf');
      expect(args['mimeType'], 'application/pdf');
      expect(await File(args['path'] as String).readAsBytes(), bytes);
      if (calls.length <= 2) {
        throw PlatformException(code: 'DOCUMENT_OUTPUT_FAILED');
      }
      return call.method == 'printDocumentFile' ? 'preview' : true;
    });

    Future<Map<String, dynamic>> send(String action, Map<String, dynamic> payload) =>
        service.handle(action, {'workspaceId': 'local-erp-workspace', ...payload});

    Future<Map<String, dynamic>> finish(String mode) async {
      final id = (await send('beginDocumentExport', {
        'fileName': 'تقرير.pdf',
        'mimeType': 'application/pdf',
        'sizeBytes': bytes.length,
        'mode': mode,
      }))['exportId'];
      await send('appendDocumentExport', {
        'exportId': id,
        'offset': 0,
        'base64': base64Encode(bytes),
      });
      return send('finishDocumentExport', {'exportId': id});
    }

    final staging = Directory('${dir.path}/nasqo-document-export');
    try {
      for (final mode in ['print', 'share']) {
        await expectLater(
          finish(mode),
          throwsA(isA<PlatformException>().having(
            (error) => error.code, 'code', 'DOCUMENT_OUTPUT_FAILED',
          )),
        );
        expect(await staging.list().toList(), isEmpty);
      }
      expect(await finish('print'), {'completed': true, 'mode': 'print', 'printState': 'preview'});
      expect(await staging.list().toList(), isEmpty);
      expect(calls, ['printDocumentFile', 'shareDocument', 'printDocumentFile']);
    } finally {
      messenger.setMockMethodCallHandler(channel, null);
      await service.dispose();
      await dir.delete(recursive: true);
    }
  });

}
