import json
import tempfile
import unittest
from pathlib import Path
from physical_profile_metrics import (
    parse_frame_timings, frame_summary, parse_am_start_wait,
    parse_total_pss_kib, collect_result, REQUIRED_SCENARIOS
)

class PhysicalProfileAcceptanceTests(unittest.TestCase):
    def test_actual_flutter_frame_structure(self):
        line='I/flutter: NASQO_QA_PROFILE_FRAME '+json.dumps({
            "sequence":1,"buildUs":1200,"rasterUs":3000,"totalUs":5000,
            "vsyncOverheadUs":400})
        frames=parse_frame_timings(line)
        self.assertEqual(len(frames),1)
        self.assertEqual(frames[0]["rasterUs"],3000)

    def test_discard_missing_malformed_and_negative_frame_data(self):
        bad='\n'.join([
            'NASQO_QA_PROFILE_FRAME {"sequence":1}',
            'NASQO_QA_PROFILE_FRAME {"sequence":1,"buildUs":-1,"rasterUs":20,"totalUs":30,"vsyncOverheadUs":0}',
            'NASQO_QA_PROFILE_FRAME not_json'])
        self.assertEqual(parse_frame_timings(bad),[])

    def test_real_60hz_budget_and_percentiles(self):
        sample=[{"sequence":i,"buildUs":2000,"rasterUs":3000,
                 "totalUs":20000 if i<5 else 14000,"vsyncOverheadUs":500}
                for i in range(40)]
        d=frame_summary(sample,60)
        self.assertEqual(d["status"],"MEASURED")
        self.assertEqual(d["overBudgetFrames"],5)
        self.assertEqual(d["jankPercent"],12.5)
        self.assertEqual(d["buildP95Ms"],2.0)

    def test_never_claim_frames_without_device_refresh_rate(self):
        self.assertEqual(frame_summary([{"totalUs":3000}],None)["status"],"NOT_MEASURED")
        self.assertEqual(frame_summary([],120)["status"],"NOT_MEASURED")

    def test_parse_android_activity_launch_actual_only(self):
        self.assertEqual(parse_am_start_wait("Status: ok\nTotalTime: 763\n"),763)
        self.assertIsNone(parse_am_start_wait("Status: ok\nThisTime: 763\n"))

    def test_parse_two_android_pss_formats(self):
        self.assertEqual(parse_total_pss_kib("TOTAL PSS: 215453"),215453)
        self.assertEqual(parse_total_pss_kib("TOTAL 10240 42 15"),10240)
        self.assertIsNone(parse_total_pss_kib("VmHWM: 204800 kB"))

    def test_missing_physical_session_is_explicit_blocker_not_zero(self):
        with tempfile.TemporaryDirectory() as temp:
            report=collect_result(Path(temp))
        self.assertEqual(report["decision"],"NOT_ACCEPTED")
        self.assertEqual(report["scenarios"]["cold_start"],"NOT_MEASURED")

    def test_missing_scenarios_cannot_be_signed_off_by_metadata(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            (root/"session.json").write_text(json.dumps({
                "sourceSha":"a"*40, "profileApkSha256":"b"*64,
                "deviceSerial":"synthetic-serial","deviceModel":"Pixel 10",
                "androidVersion":"16","webViewVersion":"test-version",
                "physicalDevice":True,"authorizedSyntheticDevice":True,
                "fixtureVerified":True,"approvedPerformanceTargets":True,
                "refreshHz":120}),encoding="utf-8")
            report=collect_result(root)
        self.assertEqual(report["decision"],"NOT_ACCEPTED")
        self.assertTrue(all("SCENARIO_NOT_MEASURED_"+s in report["blockers"]
                            for s in REQUIRED_SCENARIOS))
        self.assertIn("INDEPENDENT_BASELINE_AND_FINAL_REVIEW_REQUIRED",report["blockers"])

if __name__=="__main__":
    unittest.main()
