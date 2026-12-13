#!/usr/bin/env python3
"""Paired isolated AOT host serialization probes. No production pass criteria."""
import json, math, pathlib, statistics, subprocess, sys

original, candidate, out_dir = sys.argv[1:]
out=pathlib.Path(out_dir); out.mkdir(parents=True,exist_ok=True)
def run(binary, mode, size, percent, tag):
    cp=subprocess.run([binary,mode,str(size),str(percent)],check=True,capture_output=True,text=True,timeout=120)
    p=out/f"{tag}.json"; p.write_text(cp.stdout,encoding="utf-8")
    (out/f"{tag}.stderr").write_text(cp.stderr,encoding="utf-8")
    x=json.loads(cp.stdout.strip().splitlines()[-1])
    assert x["mode"]==mode and x["rowsPerCollection"]==size and x["unverifiedPercent"]==percent
    assert x["ledgerRows"]==x["inventoryRows"]==size
    assert x["unverifiedInventoryRows"]==size*percent//100
    assert x["bytes"]>0 and len(x["sha256"])==64 and x["createUs"]>0
    assert x["rssAfterCreateKiB"]>=x["rssAfterFixtureKiB"]>=x["rssInitialKiB"]>0
    if mode!="legacy":
        assert 0<x["writerPeakBytes"]<=64*1024 and x["readUs"]>0
    return x
def stats(values):
    return {"median":statistics.median(values),"p95NearestRank":sorted(values)[math.ceil(.95*len(values))-1],"samples":values}
def comparable(a,b):
    return (a["bytes"],a["sha256"])==(b["bytes"],b["sha256"])
run(original,"original",10000,0,"warmup-original")
run(candidate,"candidate",10000,0,"warmup-candidate")
summary=[]
for n in (10000,50000,100000):
    for pct in (0,5):
        key=f"{n}-{pct}"
        reference=run(original,"legacy",n,pct,key+"-legacy")
        pairs={"original":[],"candidate":[]}
        for i in range(5):
            order=[("original",original),("candidate",candidate)]
            if i%2: order.reverse()
            for mode,binary in order:
                x=run(binary,mode,n,pct,key+f"-{mode}-{i+1}")
                assert comparable(x,reference),f"byte/digest drift: {key}/{mode}/{i}"
                pairs[mode].append(x)
        fields=("createUs","readUs","rssAfterCreateKiB","rssAfterReadKiB","writerPeakBytes")
        metrics={mode:{field:stats([x[field] for x in xs]) for field in fields} for mode,xs in pairs.items()}
        a=metrics["original"]["createUs"]["median"]; b=metrics["candidate"]["createUs"]["median"]
        record={"scenario":key,"rowsPerCollection":n,"unverifiedPercent":pct,
          "bytes":reference["bytes"],"sha256":reference["sha256"],"exactWireParity":True,
          "samplesPerVariant":5,"metrics":metrics,"createMedianChangePercent":100*(b-a)/a,
          "officialPhysicalAcceptance":"NOT_TESTED","financialEngineAcceptance":"NOT_TESTED"}
        summary.append(record)
        print(json.dumps({"scenario":key,"baselineCreateUs":a,"candidateCreateUs":b,
             "changePercent":record["createMedianChangePercent"],
             "baselineRssKiB":metrics["original"]["rssAfterCreateKiB"]["median"],
             "candidateRssKiB":metrics["candidate"]["rssAfterCreateKiB"]["median"],
             "wireParity":True},separators=(",",":")),flush=True)
result={"scope":"PR33 isolated Dart AOT serializer only","samplesPerVariant":5,
        "p95Note":"nearest-rank empirical p95 with n=5 is the maximum; exploratory only",
        "performanceBudgetApproved":False,"actualSQLite":False,"physicalProfile":False,
        "scenarios":summary,"exactWireParityAll":len(summary)==6 and all(x["exactWireParity"] for x in summary)}
assert result["exactWireParityAll"]
(out/"comparison.json").write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
