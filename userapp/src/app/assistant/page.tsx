"use client";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Camera, Drill, MapPin, Projector, Speaker, RotateCcw, Send, Sparkles, Mic, Volume2, LoaderCircle, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { cityBySlug, type Recommendation, type RecommendResponse } from "@rentsathi/shared";
import { api } from "@/lib/api";
import { fmt, mediaUrl, money, titleOf } from "@/lib/format";
import { useI18n } from "@/components/i18n-provider";
import { EquipmentImage } from "@/components/equipment-image";
import { ResultReveal } from "@/components/result-reveal";
import { methodKey } from "@/components/availability";
import { Alert, Button } from "@/components/ui";
import type { MessageKey } from "@/i18n/messages";

type Bubble = {
  from: "me" | "bot";
  text: string;
  response?: RecommendResponse;
};

type SpeechRecognitionResult = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type BrowserSpeechRecognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionResult) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

const examples = [
  { key: "projector", Icon: Projector, color: "bg-accent text-primary" },
  { key: "camera", Icon: Camera, color: "bg-info/10 text-info" },
  { key: "speakers", Icon: Speaker, color: "bg-pending-bg text-pending" },
  { key: "drill", Icon: Drill, color: "bg-violet-500/10 text-violet-700 dark:text-violet-300" },
] as const;

export default function AssistantPage() {
  const { t } = useI18n();
  const input = useRef<HTMLTextAreaElement>(null);
  const [messages, setMessages] = useState<string[]>([]);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [text, setText] = useState("");
  const [voice, setVoice] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [isSpeaking, setIsSpeaking] = useState(false);
  const { data: available } = useQuery({
    queryKey: ["assistant", "examples"],
    queryFn: () => api<string[]>("/recommendations/examples", { toast: false }),
  });
  const templates = examples.filter(({ key }) => available?.includes(key));
  const transcript = useRef<HTMLDivElement>(null);

  const speakText = (value: string) => {
  if (!("speechSynthesis" in window)) {
    alert("Voice output is not supported in this browser.");
    return;
  }

  window.speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(value);
  utterance.lang = navigator.language || "en-US";
  utterance.onstart = () => setIsSpeaking(true);
  utterance.onend = () => setIsSpeaking(false);
  utterance.onerror = () => setIsSpeaking(false);

  window.speechSynthesis.speak(utterance);
};

  const ask = useMutation({
    mutationFn: (body: { messages: string[]; previousIds?: string[] }) =>
      api<RecommendResponse>("/recommendations", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: (r) => {
      const question = r.clarification?.trim() || (r.ask ? t(`asst.ask.${r.ask}` as MessageKey) : "");
      setBubbles((previous) => [...previous, question
        ? { from: "bot", text: question }
        : { from: "bot", text: "", response: r }]);
      feedback.reset();
    },
  });
  useEffect(() => {
    const pane = transcript.current;
    if (!pane || !bubbles.length) return;
    const last = pane.querySelector("ol > li:last-child");
    pane.scrollTop = bubbles.at(-1)?.response && last
      ? pane.scrollTop + last.getBoundingClientRect().top - pane.getBoundingClientRect().top - 12
      : pane.scrollHeight;
  }, [bubbles, ask.isPending, ask.isError]);

  const send = (msg: string) => {
    const next = msg ? [...messages, msg].slice(-8) : messages;
    setMessages(next);
    setBubbles((b) => [...b, { from: "me", text: msg }]);
    const previous = bubbles.findLast((bubble) => bubble.response)?.response;
    const previousIds = previous && [...previous.results, ...previous.packages].map((item) => item.id);
    ask.mutate({ messages: next, previousIds });
  };
  const reset = () => {
    setVoiceError("");
    setMessages([]); setBubbles([]); setText(""); ask.reset();
  };
  const r = ask.data;
  const pending = r?.ask ?? null;

  const feedback = useMutation({
    mutationFn: (helpful: boolean) => api(`/recommendations/${r!.eventId}/feedback`, { method: "POST", body: JSON.stringify({ helpful }) }),
  });
  const chatting = messages.length > 0;
  return (
    <div className={chatting ? "rs-assistant-chat -mx-1 flex sm:mx-0 flex-col overflow-hidden rounded-3xl border border-line bg-surface shadow-card" : "mx-auto max-w-[56rem] space-y-6"}>
      <header className={chatting ? "flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-6" : "relative isolate pt-3 text-center sm:pt-8"}>
        {!chatting && <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-8 -bottom-24 -z-10 bg-[radial-gradient(ellipse_at_center,var(--rs-accent),transparent_70%)]" />}
        <div className={chatting ? "flex items-center gap-3" : "grid justify-items-center gap-3"}>
          <span className={chatting ? "inline-flex items-center gap-2 font-heading text-sm font-bold sm:text-lg" : "inline-flex items-center gap-2 rounded-full border border-primary/15 bg-surface px-3.5 py-2 text-sm font-bold text-primary"}>
            <span className={chatting ? "grid size-8 place-items-center rounded-xl bg-primary text-primary-fg" : ""}><Sparkles size={17} aria-hidden /></span>{t("asst.title")}
          </span>
          <h1 className={chatting ? "sr-only" : "font-heading text-3xl font-extrabold tracking-tight sm:text-[2.75rem] sm:leading-tight"}>{t(chatting ? "asst.title" : "asst.headline")}</h1>
          {!chatting && <p className="max-w-xl text-sm leading-relaxed text-muted sm:text-base">{t("asst.lead")}</p>}
        </div>
        {chatting && <Button variant="ghost" disabled={ask.isPending || voice} onClick={reset} className="shrink-0 px-3 text-xs sm:text-sm"><RotateCcw size={15} aria-hidden />{t("asst.startOver")}</Button>}
      </header>

      <div className={chatting ? "flex min-h-0 flex-1 flex-col" : "space-y-4"}>
      <div ref={transcript} className={chatting ? "min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain bg-canvas p-3 sm:p-6" : "hidden"}>
      <ol className="space-y-4 empty:hidden" aria-live="polite">
        {bubbles.map((b, i) => (
          <li
            key={i}
            className={
              b.response
                ? "w-full"
                : `flex ${b.from === "me" ? "justify-end" : "justify-start"}`
            }
          >
            {b.response ? (
              <div className="w-full">
                <Results
                  r={b.response}
                  onClick={(id) => {
                    if (b.response?.eventId) {
                      api(`/recommendations/${b.response.eventId}/feedback`, {
                        method: "POST",
                        body: JSON.stringify({ clickedId: id }),
                        keepalive: true,
                      }).catch(() => {});
                    }
                  }}
                />

              </div>
            ) : (
              <>
              {b.from === "bot" && <span className="me-2 grid size-8 shrink-0 place-items-center rounded-xl bg-accent text-primary"><Sparkles size={16} aria-hidden /></span>}
              <div
                className={`flex max-w-[85%] items-center gap-2 rounded-2xl px-4 py-3 text-sm leading-relaxed sm:text-base ${
                  b.from === "me"
                    ? "rounded-ee-md bg-primary text-primary-fg"
                    : "rounded-es-md border border-line bg-surface"
                }`}
              >
                <p dir="auto" className="min-w-0 whitespace-pre-wrap wrap-anywhere">{b.text}</p>
                {b.from === "bot" && (
                  <button
                    type="button"
                    onClick={() => speakText(b.text)}
                    aria-label={t("asst.listen")}
                    className={`shrink-0 ${isSpeaking ? "text-primary" : "text-muted"}`}
                  >
                    <Volume2 size={18} />
                  </button>
                )}
              </div>
              </>
            )}
          </li>
        ))}
      </ol>

      {ask.isPending && <p role="status" className="text-sm text-muted">{t("common.loading")}</p>}
      {ask.isError && <Alert tone="error">{t("asst.error")} <Button variant="ghost" onClick={() => ask.variables && ask.mutate(ask.variables)}>{t("common.retry")}</Button></Alert>}

      {pending === "item" && templates.length > 0 && !ask.isPending && (
        <div className="flex flex-wrap gap-2">
          {templates.map(({ key, Icon }) => (
            <Button key={key} disabled={voice} variant="ghost" onClick={() => {
              setText(t(`asst.prompt.${key}`));
              input.current?.focus();
            }}><Icon size={16} aria-hidden />{t(`asst.template.${key}`)}</Button>
          ))}
        </div>
      )}
      {r && !r.ask && !ask.isPending && r.eventId && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {feedback.isSuccess ? <p className="text-muted">{t("asst.thanks")}</p> : (
            <>
              <span>{t("asst.helpful")}</span>
              <Button variant="ghost" disabled={feedback.isPending} loading={feedback.isPending && feedback.variables === true} onClick={() => feedback.mutate(true)}>{t("asst.yes")}</Button>
              <Button variant="ghost" disabled={feedback.isPending} loading={feedback.isPending && feedback.variables === false} onClick={() => feedback.mutate(false)}>{t("asst.no")}</Button>
            </>
          )}
        </div>
      )}
      {feedback.isError && <Alert tone="error">{t("asst.error")}</Alert>}

      </div>
      {voiceError && <Alert tone="error">{voiceError}</Alert>}
      {voice ? (
        <VoiceRecorder chatting={chatting} onCancel={() => setVoice(false)}
          onError={(message) => { setVoiceError(message); setVoice(false); }}
          onTranscript={(words) => {
            setVoice(false);
            const combined = [text.trim(), words].filter(Boolean).join(" ");
            if (combined.length > 500) {
              setText(combined);
              setVoiceError(t("asst.tooLong"));
              return;
            }
            setText("");
            send(combined);
          }} />
      ) : (
      <form
        className={chatting ? "flex shrink-0 items-center gap-2 border-t border-line bg-surface p-3 sm:px-5" : `rounded-3xl border border-line bg-surface p-3 shadow-lift transition-shadow focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/10 sm:p-4`}
        onSubmit={(e) => {
          e.preventDefault();
          const v = text.trim();
          if (!v || v.length > 500 || ask.isPending) return;
          setVoiceError("");
          setText("");
          send(v);
        }}
      >
        <label htmlFor="asst-input" className="sr-only">{t("asst.placeholder")}</label>
        <div className="min-w-0 flex-1">
          <textarea
            ref={input}
            rows={chatting ? 1 : 3}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            id="asst-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={500}
            placeholder={t("asst.placeholder")}
            className={chatting ? "block w-full resize-none rounded-xl bg-canvas px-3 py-3 text-base leading-6 placeholder:text-muted focus:outline-primary" : "block w-full resize-none bg-transparent px-2 py-1 text-base leading-relaxed outline-none placeholder:text-muted sm:text-lg"}
            dir="auto"
          />

        </div>
        <div className={chatting ? "flex shrink-0 items-center gap-2" : "mt-2 flex items-center gap-2 border-t border-line pt-3"}>
          {!chatting && <span className="me-auto flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted sm:text-sm">
            <span dir="ltr">{text.length}/500</span>
          </span>}
        <Button type="button" variant="ghost" size="icon" title={t("asst.voice")} aria-label={t("asst.voice")}
          className="border-primary/20 bg-accent text-primary hover:bg-primary hover:text-primary-fg"
          disabled={ask.isPending} onClick={() => {
            window.speechSynthesis?.cancel();
            setVoiceError("");
            setVoice(true);
          }}>
          <Mic size={19} aria-hidden />
        </Button>
        <Button type="submit" aria-label={t("asst.send")} className={chatting ? "max-sm:size-11 max-sm:px-0" : ""} disabled={!text.trim() || text.trim().length > 500} loading={ask.isPending}><Send size={16} className="rtl:-scale-x-100" aria-hidden /><span className={chatting ? "max-sm:hidden" : ""}>{t("asst.send")}</span></Button>
        </div>
      </form>
      )}
      {!chatting && templates.length > 0 && (
        <section className="pt-3" aria-labelledby="templates">
          <h2 id="templates" className="mb-3 text-sm font-semibold text-muted">{t("asst.templates")}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {templates.map(({ key, Icon, color }) => {
              const prompt = t(`asst.prompt.${key}`);
              return (
                <button key={key} type="button" disabled={voice}
                  className="group flex items-start gap-3 rounded-2xl border border-line bg-surface p-4 text-start transition hover:border-primary/50 hover:shadow-card focus-visible:outline-primary"
                  onClick={() => {
                    setText(prompt);
                    input.current?.focus();
                    input.current?.setSelectionRange(prompt.length, prompt.length);
                  }}>
                  <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${color}`}><Icon size={20} aria-hidden /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold">{t(`asst.template.${key}`)}</span>
                    <span className="mt-1 block text-sm leading-relaxed text-muted">{prompt}</span>
                  </span>
                  <ArrowUpRight size={17} aria-hidden className="shrink-0 text-muted group-hover:text-primary rtl:-scale-x-100" />
                </button>
              );
            })}
          </div>
        </section>
      )}
      {!chatting && <Link href="/search" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary hover:underline">
        {t("saved.browse")}<ArrowRight size={16} className="rtl:-scale-x-100" aria-hidden />
      </Link>}
      </div>
    </div>
  );
}

function Results({ r, onClick }: { r: RecommendResponse; onClick: (id: string) => void }) {
  const { t, locale } = useI18n();
  const cities = r.filters.cityRequests ?? [];
  const grouped = cities.length > 1 && r.results.length > 0;
  return (
    <div className="space-y-4">
      {r.locationFallback && <Alert tone="pending">{t("asst.otherCities")}</Alert>}

      {r.results.length === 0 && r.packages.length === 0 && (
        <Alert tone="pending">
          <p className="font-medium">{t("unmet.title")}</p>
          <ul className="mt-1 list-inside list-disc">{r.unmet.map((u) => <li key={u}>{t(`unmet.${u}` as MessageKey)}</li>)}</ul>
        </Alert>
      )}
      {grouped && cities.map(({ slug, count }) => {
        const city = cityBySlug(slug);
        const items = r.results.filter(x => x.facts.city === city?.nameEn);
        if (!items.length) return null;
        return <section key={slug} className="space-y-3">
          <h2 className="flex items-center gap-2 text-lg font-bold">
            {locale === "ur" ? city?.nameUr : city?.nameEn}
            <span className="rounded-full bg-accent px-2 py-1 text-xs text-primary" dir="ltr">{items.length}{count ? ` / ${count}` : ""}</span>
          </h2>
          <div className="grid gap-3 md:grid-cols-2">
            {items.map((x, index) => <ResultReveal key={x.id} index={index} requested><Match x={x} onClick={onClick} /></ResultReveal>)}
          </div>
        </section>;
      })}
      {!grouped && r.results.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xl font-bold">{t(r.results.length === 1 && !r.packages.length ? "asst.bestMatch" : "asst.results")}</h2>
          <div className={r.results.length === 1 ? "" : "grid gap-3 md:grid-cols-2"}>
            {r.results.map((x, index) => <ResultReveal key={x.id} index={index} requested><Match x={x} onClick={onClick} /></ResultReveal>)}
          </div>
        </section>
      )}
      {r.packages.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xl font-bold">{t("asst.packages")}</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {r.packages.map((x, index) => <ResultReveal key={x.id} index={index} requested><Match x={x} onClick={onClick} /></ResultReveal>)}
          </div>
        </section>
      )}
    </div>
  );
}

/** One match with reasons built only from catalog facts the server returned. */
function Match({ x, onClick }: { x: Recommendation; onClick: (id: string) => void }) {
  const { t, locale } = useI18n();
  const f = x.facts;
  const method = f.method?.toLowerCase();
  const priceLabel = method && ["daily", "hourly", "daily+hourly"].includes(method)
    ? t(methodKey(method)) : t("price.rent");
  const href = x.kind === "package" ? `/packages/${x.slug}` : `/equipment/${x.slug}`;
  return (
    <Link href={href} target="_blank" rel="noopener noreferrer" onClick={() => onClick(x.id)}
      className="group block h-full overflow-hidden rounded-2xl border border-line bg-surface shadow-card transition hover:border-primary/50 hover:shadow-lift">
      <div className="flex items-start gap-3 p-3 sm:p-4">
        <div className="relative size-20 shrink-0 overflow-hidden rounded-xl bg-canvas sm:size-24">
          <EquipmentImage src={mediaUrl(x.photo, x.slug)} sizes="96px" />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <h3 className="font-heading text-sm leading-snug font-bold wrap-anywhere group-hover:text-primary sm:text-base" dir="auto">{titleOf(x, locale)}</h3>
          <p className="flex items-center gap-1 text-xs text-muted"><MapPin size={13} className="shrink-0" aria-hidden />{[f.area, f.city].filter(Boolean).join(", ")}{f.distanceKm !== null && ` · ${fmt(t("why.away"), { km: f.distanceKm })}`}</p>
          <p className={`inline-flex rounded-lg px-2 py-1 text-xs font-medium ${f.freeUnits === null ? "bg-canvas text-muted" : "bg-accent text-primary"}`}>
            {f.freeUnits === null ? t("why.notChecked") : fmt(t("why.free"), { n: f.freeUnits })}
          </p>
        </div>
        <ArrowUpRight size={17} className="shrink-0 text-muted group-hover:text-primary rtl:-scale-x-100" aria-hidden />
      </div>
      <div className="mx-4 flex flex-wrap items-end justify-between gap-2 border-t border-line py-3 text-xs text-muted">
        <div><span>{priceLabel}</span>
          <strong className="block text-lg font-extrabold text-primary"><bdi>{money(f.rent)}</bdi></strong>
        </div>
        <div className="text-end">{t("price.deposit")}<bdi className="block text-sm font-semibold text-ink">{money(f.deposit)}</bdi></div>
        {x.kind === "package" && !!f.itemCount && <p className="w-full">{fmt(t("why.kit"), { n: f.itemCount, p: (f.discountBps ?? 0) / 100 })}</p>}
        {f.deliveryFee !== null && <p className="w-full">{fmt(t("why.delivery"), { fee: money(f.deliveryFee) })}</p>}
      </div>
    </Link>
  );
}

// A pair of bars at each distance from the centre traces the same audio sample.
const WAVE_RADIUS = 80;

function VoiceRecorder({ chatting, onCancel, onError, onTranscript }: {
  chatting: boolean;
  onCancel: () => void;
  onError: (message: string) => void;
  onTranscript: (value: string) => void;
}) {
  const { t, locale } = useI18n();
  const [phase, setPhase] = useState<"starting" | "recording" | "transcribing">("starting");
  const [seconds, setSeconds] = useState(0);
  const bars = useRef<HTMLDivElement>(null);
  const stop = useRef<() => void>(() => {});
  const callbacks = useRef({ onError, onTranscript, t });
  useEffect(() => { callbacks.current = { onError, onTranscript, t }; }, [onError, onTranscript, t]);

  useEffect(() => {
    let cancelled = false;
    let finished = false;
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    let recorder: MediaRecorder | undefined;
    let recognition: BrowserSpeechRecognition | undefined;
    let silence: ReturnType<typeof setTimeout> | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let frame = 0;
    const chunks: Blob[] = [];
    const release = () => {
      clearTimeout(silence);
      clearInterval(timer);
      cancelAnimationFrame(frame);
      if (recognition) {
        recognition.onend = recognition.onresult = recognition.onerror = null;
        recognition.stop();
        recognition = undefined;
      }
      stream?.getTracks().forEach(track => track.stop());
      if (context) void context.close();
      context = undefined;
    };
    const finish = () => {
      if (finished || cancelled || recorder?.state !== "recording") return;
      finished = true;
      setPhase("transcribing");
      recorder.stop();
      release();
    };
    stop.current = finish;

    const start = async () => {
      const audio = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (cancelled) { audio.getTracks().forEach(track => track.stop()); return; }
      stream = audio;
      context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      context.createMediaStreamSource(audio).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      const levels = new Float32Array(WAVE_RADIUS);
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
      let envelope = 0;
      let previous = 0;
      const draw = (now: number) => {
        if (now - previous >= (reducedMotion.matches ? 200 : 40) && bars.current) {
          previous = now;
          analyser.getByteTimeDomainData(samples);
          let power = 0;
          for (const sample of samples) power += ((sample - 128) / 128) ** 2;
          // Compress loud peaks and smooth the decay between syllables.
          const rms = Math.sqrt(power / samples.length);
          const level = Math.tanh(8 * Math.max(0, rms - 0.008));
          envelope += (level - envelope) * (level > envelope ? 0.85 : 0.32);
          levels.copyWithin(1, 0);
          levels[0] = envelope;
          const track = bars.current;
          const radius = Math.min(WAVE_RADIUS, Math.ceil(track.clientWidth / 12));
          for (let i = 0; i < radius; i++) {
            const taper = Math.cos(i / radius * Math.PI / 2);
            const amplitude = (reducedMotion.matches ? envelope : levels[i]!) * taper;
            const height = 3 + 37 * amplitude;
            for (const index of [WAVE_RADIUS - 1 - i, WAVE_RADIUS + i]) {
              const bar = track.children[index] as HTMLElement;
              bar.style.height = height + "px";
              bar.style.opacity = String(0.18 + 0.25 * taper + 0.57 * amplitude);
            }
          }
        }
        frame = requestAnimationFrame(draw);
      };
      recorder = new MediaRecorder(audio, MediaRecorder.isTypeSupported("audio/webm") ? { mimeType: "audio/webm" } : undefined);
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = async () => {
        if (cancelled) return;
        release();
        setPhase("transcribing");
        try {
          const blob = new Blob(chunks, { type: recorder?.mimeType || "audio/webm" });
          if (!blob.size) throw new Error("Empty recording");
          const audioBase64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          });
          if (cancelled) return;
          const response = await api<{ transcript: string }>("/transcribe", {
            method: "POST", body: JSON.stringify({ audioBase64, mimeType: blob.type }),
          });
          if (!response.transcript?.trim()) throw new Error("Empty transcript");
          if (!cancelled) callbacks.current.onTranscript(response.transcript.trim());
        } catch {
          if (!cancelled) callbacks.current.onError(callbacks.current.t("asst.voiceFailed"));
        }
      };
      recorder.start();
      setPhase("recording");
      const started = Date.now();
      timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
      frame = requestAnimationFrame(draw);

      // Speech recognition is optional. Recording and manual submission work without it.
      const browser = window as Window & {
        SpeechRecognition?: new () => BrowserSpeechRecognition;
        webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
      };
      const Recognition = browser.SpeechRecognition || browser.webkitSpeechRecognition;
      if (Recognition) {
        try {
          recognition = new Recognition();
          recognition.lang = locale === "ur" ? "ur-PK" : navigator.language;
          recognition.interimResults = true;
          recognition.continuous = true;
          recognition.onresult = () => {
            clearTimeout(silence);
            silence = setTimeout(finish, 2500);
          };
          recognition.start();
        } catch { recognition = undefined; }
      }
    };
    void start().catch(() => {
      if (!cancelled) callbacks.current.onError(callbacks.current.t("asst.micFailed"));
    });
    return () => {
      cancelled = true;
      if (recorder?.state === "recording") recorder.stop();
      release();
    };
  }, [locale]);

  const recording = phase === "recording";
  const elapsed = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
  return (
    <section className={chatting ? "shrink-0 border-t border-line bg-surface p-3" : "rounded-3xl border border-primary/25 bg-surface p-3 shadow-lift sm:p-4"}>
      <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-accent/70 p-3 sm:gap-5 sm:p-4">
        <div className="flex items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-primary-fg ring-4 ring-primary/10">
            {recording ? <Mic size={21} aria-hidden /> : <LoaderCircle className="animate-spin" size={21} aria-hidden />}
          </span>
          <div>
            <p role="status" className="text-sm font-bold">{t(recording ? "asst.listening" : phase === "starting" ? "asst.micStarting" : "asst.transcribe")}</p>
            <div className="flex items-center gap-1.5 text-xs font-medium tabular-nums text-muted">
              {recording && <span className="size-2 rounded-full bg-red-500 motion-safe:animate-pulse" />}
              <bdi dir="ltr">{elapsed}</bdi>
            </div>
          </div>
        </div>
        <div ref={bars} aria-hidden dir="ltr"
          className="flex h-12 min-w-0 flex-1 items-center justify-center gap-[3px] overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_9%,black_91%,transparent)]">
          {Array.from({ length: WAVE_RADIUS * 2 }, (_, i) => (
            <span key={i} className="size-[3px] shrink-0 rounded-full bg-primary opacity-25 motion-safe:transition-[height,opacity] motion-safe:duration-75 motion-safe:ease-out" />
          ))}
        </div>
        {recording && <button type="button" onClick={() => stop.current()} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-bold text-primary-fg hover:brightness-110 sm:w-auto">
          <Square size={13} fill="currentColor" aria-hidden />{t("asst.stopSend")}
        </button>}
      </div>
      <div className="mt-2 flex items-center justify-between gap-3 px-1">
        <p className="text-xs text-muted">{recording ? t("asst.voiceHint") : t("asst.voice")}</p>
        <button type="button" className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold hover:bg-canvas" onClick={onCancel}>
          <X size={16} aria-hidden />{t("common.cancel")}
        </button>
      </div>
    </section>
  );
}
