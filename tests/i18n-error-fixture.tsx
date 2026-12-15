import { useState } from "react";
import { createRoot } from "react-dom/client";
import { MobileRuntime } from "../src/mobile";
import { BackupNameModal } from "../src/components/BackupNameModal";
import "../src/styles.css";
import "../src/prototype.css";

// Isolated synthetic callbacks; no server, tokens, financial data or provider.
function App() {
  const [opened, setOpened] = useState(true);
  const [attempts, setAttempts] = useState(0);
  const [saved, setSaved] = useState(0);
  const saveLocal = async (name: string) => {
    setAttempts(a => a + 1);
    if (name !== "NASQO-VALID") throw new Error("Error: Invalid settings");
    setSaved(s => s + 1);
    return "saved" as const;
  };
  const saveToDrive = async (_name: string) => {
    setAttempts(a => a + 1);
    throw new Error("TypeError: PRIVATE_SENTINEL token=SECRET");
  };
  return (
    <MobileRuntime>
      <output data-testid="i18n-save-attempts">{attempts}</output>
      <output data-testid="i18n-saved-count">{saved}</output>
      {opened ? (
        <BackupNameModal open onClose={() => setOpened(false)}
          onSaveLocal={saveLocal} onSaveToGoogle={saveToDrive} />
      ) : <p data-testid="i18n-backup-closed">اكتمل الحفظ بعد تأكيد الخدمة.</p>}
    </MobileRuntime>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
