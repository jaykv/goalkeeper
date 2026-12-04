import { defineWebIntegration } from '@goalkeeper/sdk/web';
import { Mic, MicOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

const Recognition = (globalThis as any).SpeechRecognition ?? (globalThis as any).webkitSpeechRecognition;

function Dictate({ insert }: { insert: (text: string) => void }) {
  const [listening, setListening] = useState(false);
  const active = useRef<any>(null);
  useEffect(() => () => active.current?.abort(), []);
  if (!Recognition) return null;
  const toggle = () => {
    if (listening) return void active.current?.stop();
    const recognition = new Recognition();
    recognition.continuous = true;
    recognition.onresult = (event: any) => insert(String(event.results[event.results.length - 1][0].transcript).trim());
    recognition.onend = () => setListening(false);
    recognition.start();
    active.current = recognition;
    setListening(true);
  };
  return (
    <button type="button" onClick={toggle} aria-label={listening ? 'Stop dictating' : 'Dictate'} aria-pressed={listening}>
      {listening ? <MicOff size={15} className="text-red-500" /> : <Mic size={15} />}
    </button>
  );
}

export default defineWebIntegration({ composerActions: [{ id: 'voice', Component: Dictate }] });
