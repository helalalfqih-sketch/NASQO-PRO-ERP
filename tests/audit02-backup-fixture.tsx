import { useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { MobileRuntime } from "../src/mobile";
import { BackupNameModal } from "../src/components/BackupNameModal";
import "../src/styles.css";
import "../src/prototype.css";

// Controllable provider boundary ONLY in this test entry point. The actual
// production modal and mobile runtime are mounted; no cloud/device calls occur.
type Attempt = { target: "local" | "cloud"; name: string; protection: boolean };
type Pending = { resolve: (value: unknown) => void; reject: (reason: Error) => void };
const attempts: Attempt[] = [];
const pending: Pending[] = [];
const fixture = { attempts, resolve: (index: number, value: unknown) => pending[index].resolve(value),
  reject: (index: number, message: string) => pending[index].reject(new Error(message)),
  reopen: () => {}, closes: 0 };
Object.assign(window, { audit02Backup: fixture });
function App() {
  const [open, setOpen] = useState(true);
  const [, render] = useState(0);
  fixture.reopen = () => {
    flushSync(() => setOpen(false));
    flushSync(() => setOpen(true));
  };
  // Deliberately accepts unknown results to exercise old/untrusted host replies.
  // This any is confined to the synthetic provider boundary, not app source.
  const save = (target: "local" | "cloud", name: string, protection = false): Promise<any> => {
    attempts.push({ target, name, protection });
    render(n => n + 1);
    return new Promise((resolve, reject) => pending.push({ resolve, reject }));
  };
  return <MobileRuntime>
    <button data-testid="outside-before">خارج الحوار قبل</button>
    <output data-testid="attempts">{attempts.length}</output>
    <output data-testid="closed-count">{fixture.closes}</output>
    <BackupNameModal open={open} allowAdvancedProtection
      onClose={() => { fixture.closes++; setOpen(false); }}
      onSaveLocal={(name, advanced) => save("local", name, advanced)}
      onSaveToGoogle={name => save("cloud", name)} />
    <button data-testid="outside-after">خارج الحوار بعد</button>
  </MobileRuntime>;
}
createRoot(document.getElementById("root")!).render(<App />);
