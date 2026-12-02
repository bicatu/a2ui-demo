import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { A2uiSurface } from "@a2ui/react";
import { MessageProcessor } from "@a2ui/web_core";
import { basicCatalog } from "@a2ui/web_core/catalogs/basic/v1";
import { availabilityCalendarCatalog } from "./availability-calendar";
import type { SurfaceModel } from "@a2ui/web_core";
import "./style.css";

type Slot = { startTime: string; endTime: string; available: boolean };
type AvailabilityDay = { date: string; available: boolean; slotCount: number };
type AvailabilityCalendar = { doctor: Doctor; days: AvailabilityDay[] };
type Doctor = {
  id: string;
  name: string;
  specialty: string;
  specialtyId: string;
  bio: string;
  slots?: Slot[];
};
type Appointment = { id: string; dateTime: string; doctorName?: string };
type ChatLine = {
  role: "user" | "assistant";
  text: string;
  debug?: {
    modelOutput: string;
    expressOutput: string | null;
    expressError: string | null;
    a2ui: unknown[];
  };
};

function dateString(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function prettyDate(value: string) {
  return new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric" }).format(new Date(`${value}T12:00:00`));
}

function prettyTime(value: string) {
  return new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, body ? {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  } : undefined);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Something went wrong.");
  return result as T;
}

function App() {
  const [message, setMessage] = useState("");
  const [date, setDate] = useState(dateString(new Date(Date.now() + 86400000)));
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [selectedDoctor, setSelectedDoctor] = useState<Doctor | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<Slot | null>(null);
  const [reason, setReason] = useState("");
  const [conversation, setConversation] = useState<ChatLine[]>([
    { role: "assistant", text: "Hello, I’m Carewell. Tell me which specialist you’re looking for, or search by a doctor’s name." },
  ]);
  const [surfaces, setSurfaces] = useState<SurfaceModel[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [appointment, setAppointment] = useState<Appointment | null>(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const slotLookupSequence = useRef(0);
  const searchSequence = useRef(0);
  const selectedDate = useRef(date);
  const bookingInProgress = useRef(false);

  const dates = useMemo(() => Array.from({ length: 14 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + i);
    return dateString(d);
  }), []);

  useEffect(() => {
    api<{ ok: boolean }>("/api/health").catch(() => setError("Agent API is not running. Start it with npm run dev:agent."));
  }, []);

  async function search(text: string) {
    if (!text.trim() || busy) return;
    const requestSequence = ++searchSequence.current;
    slotLookupSequence.current += 1;
    setBusy(true);
    setError("");
    setNotice("");
    setAppointment(null);
    setSelectedDoctor(null);
    setSelectedSlot(null);
    setSlots([]);
    setSlotsLoading(false);
    setDoctors([]);
    setSurfaces([]);
    try {
      const result = await api<{
        reply: string;
        doctors: Doctor[];
        date: string | null;
        calendar?: AvailabilityCalendar;
        a2ui: unknown[];
        modelOutput: string;
        expressOutput: string | null;
        expressError: string | null;
        uiError?: string;
      }>("/api/chat", {
        message: text,
        date,
        history: conversation.map(({ role, text }) => ({ role, text })),
      });
      if (requestSequence !== searchSequence.current) return;
      setConversation((current) => [
        ...current,
        { role: "user", text: text.trim() },
        { role: "assistant", text: result.reply, debug: {
          modelOutput: result.modelOutput,
          expressOutput: result.expressOutput,
          expressError: result.expressError,
          a2ui: result.a2ui,
        } },
      ]);
      setDoctors(result.doctors);
      if (result.date && dates.includes(result.date)) {
        selectedDate.current = result.date;
        setDate(result.date);
      }
      if (result.a2ui.length) {
        const processor = new MessageProcessor([
          basicCatalog,
          availabilityCalendarCatalog as unknown as typeof basicCatalog,
        ], (action) => {
          if (requestSequence !== searchSequence.current || bookingInProgress.current) return;
          const doctorId = action.context.doctorId;
          if (typeof doctorId !== "string") return;
          if (action.name === "select_calendar_date") {
            const selectedDay = result.calendar?.days.find((day) =>
              day.date === action.context.date && day.available,
            );
            const calendarDoctor = result.calendar?.doctor;
            if (!selectedDay || !calendarDoctor || calendarDoctor.id !== doctorId) return;
            selectedDate.current = selectedDay.date;
            setDate(selectedDay.date);
            void selectDoctor(calendarDoctor, selectedDay.date);
            return;
          }
          if (action.name !== "select_doctor") return;
          const doctor = result.doctors.find((candidate) => candidate.id === doctorId);
          if (doctor) void selectDoctor(doctor, selectedDate.current);
        });
        processor.processMessages(result.a2ui as never[]);
        setSurfaces(Array.from(processor.model.surfacesMap.values()) as SurfaceModel[]);
      } else {
        setSurfaces([]);
      }
      if (result.uiError) console.warn("A2UI response could not be rendered:", result.uiError);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Search failed.");
    } finally {
      setBusy(false);
    }
  }

  async function selectDoctor(doctor: Doctor, appointmentDate: string) {
    setSelectedDoctor(doctor);
    setSelectedSlot(null);
    setSlots([]);
    setError("");
    const requestSequence = ++slotLookupSequence.current;
    setSlotsLoading(true);
    try {
      const result = await api<{ slots: Slot[] }>("/api/slots", { doctorId: doctor.id, date: appointmentDate });
      if (requestSequence === slotLookupSequence.current) setSlots(result.slots);
    } catch (cause) {
      if (requestSequence === slotLookupSequence.current) {
        setSlots([]);
        setError(cause instanceof Error ? cause.message : "Could not load appointment times.");
      }
    } finally {
      if (requestSequence === slotLookupSequence.current) setSlotsLoading(false);
    }
  }

  async function chooseDate(value: string) {
    selectedDate.current = value;
    setDate(value);
    if (selectedDoctor) await selectDoctor(selectedDoctor, value);
  }

  async function book() {
    if (!selectedDoctor || !selectedSlot || !reason.trim() || bookingInProgress.current) return;
    bookingInProgress.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ appointment: Appointment }>("/api/book", {
        doctorId: selectedDoctor.id,
        date,
        dateTime: selectedSlot.startTime,
        reason,
      });
      setAppointment({ ...result.appointment, doctorName: selectedDoctor.name });
      setNotice("Your appointment is booked.");
      setDoctors([]);
      setSurfaces([]);
      setSelectedDoctor(null);
      setSelectedSlot(null);
      setReason("");
      setSlots([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Booking failed. Please choose another time.");
    } finally {
      bookingInProgress.current = false;
      setBusy(false);
    }
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="Carewell home"><span className="brand-mark">✳</span> carewell<span className="brand-dot">.</span></a>
        <div className="topbar-right"><span className="local-pill"><i /> LOCAL DEMO</span><span className="avatar">A</span></div>
      </header>

      <section className="workspace">
        <aside className="intro">
          <div className="eyebrow"><span>✦</span> A LITTLE HELP GOES A LONG WAY</div>
          <h1>Care that fits<br />your <em>life.</em></h1>
          <p className="intro-copy">Find the right specialist and a time that works. I’ll take care of the details.</p>
          <div className="trust-note"><span className="shield">✓</span><span><b>Simple, secure, and human.</b><br />Your appointment is only booked when you confirm.</span></div>
          <div className="leaf-art" aria-hidden="true"><span>✳</span><span>✦</span><span>✳</span></div>
        </aside>

        <section className="booking-panel" aria-label="Appointment assistant">
          <div className="panel-heading">
            <div className="assistant-avatar"><span>✳</span></div>
            <div><h2>Your care assistant</h2><p><i className="online" /> Here to help you find a specialist</p></div>
            <button className="more-button" aria-label="More options">···</button>
          </div>

          <div className="conversation">
            <div className="day-divider"><span>YOUR APPOINTMENT STUDIO</span></div>
            {conversation.map((line, index) => line.role === "assistant" ? <div className="assistant-message" key={index}>
              <span className="message-avatar">✳</span>
              <div className="message-content">
                <span className="sender">CAREWELL <time>{index === conversation.length - 1 ? "JUST NOW" : "EARLIER"}</time></span>
                <p>{line.text}</p>
                {index === conversation.length - 1 && surfaces.map((surface, surfaceIndex) => <div className="a2ui-response" key={surfaceIndex}><A2uiSurface surface={surface as never} /></div>)}
                {line.debug && <details className="response-details">
                  <summary>Inspect model &amp; A2UI output</summary>
                  <h4>Raw OpenCode search intent</h4>
                  <pre>{line.debug.modelOutput}</pre>
                  <h4>Raw A2UI Express model output</h4>
                  <pre>{line.debug.expressOutput ?? (line.debug.expressError ? "No Express response was returned." : "Express generation is not used for doctor search.")}</pre>
                  {line.debug.expressError && <p className="express-error">Express compilation failed; the deterministic calendar renderer was used. {line.debug.expressError}</p>}
                  <h4>Compiled A2UI wire JSON sent to the renderer</h4>
                  <pre>{JSON.stringify(line.debug.a2ui, null, 2)}</pre>
                </details>}
              </div>
            </div> : <div className="user-message" key={index}><p>{line.text}</p></div>)}

            {selectedDoctor && <div className="availability">
              <div className="section-title"><div><span className="step">02</span><h3>Find a time</h3></div><span className="timezone">YOUR LOCAL TIME</span></div>
              <label className="date-label" htmlFor="date">Choose a day</label>
              <select id="date" value={date} onChange={(event) => void chooseDate(event.target.value)}>
                {dates.map((day) => <option key={day} value={day}>{prettyDate(day)}</option>)}
              </select>
              {slotsLoading ? <p className="empty-slots" role="status">Checking current availability…</p> : slots.length ? <div className="slot-grid">
                {slots.map((slot) => <button key={slot.startTime} onClick={() => setSelectedSlot(slot)} className={`slot ${selectedSlot?.startTime === slot.startTime ? "active" : ""}`}>{prettyTime(slot.startTime)}</button>)}
              </div> : <p className="empty-slots">No open times on this day. Try another date.</p>}
              {selectedSlot && <div className="confirm-card">
                <div className="confirm-top"><span>03 · YOUR VISIT</span><span className="confirm-check">✓</span></div>
                <p><b>{selectedDoctor.name}</b><br />{prettyDate(date)} at {prettyTime(selectedSlot.startTime)}</p>
                <label htmlFor="reason">What brings you in?</label>
                <input id="reason" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="e.g. Annual checkup" maxLength={180} />
                <button className="confirm-button" disabled={!reason.trim() || busy} onClick={() => void book()}>
                  {busy ? "Booking…" : "Confirm appointment"} <span>→</span>
                </button>
                <small>Nothing is booked until you confirm.</small>
              </div>}
            </div>}

            {appointment && <div className="success-card"><span className="success-icon">✓</span><div><b>{notice}</b><p>{appointment.doctorName ?? "Your specialist"} · {prettyDate(appointment.dateTime.slice(0, 10))} at {prettyTime(appointment.dateTime)}</p><small>Confirmation {appointment.id}</small></div></div>}
            {error && <div className="error-banner" role="alert"><span>!</span>{error}</div>}
            {busy && <div className="thinking"><span /><span /><span /> Finding the right care</div>}
          </div>

          <div className="composer-area">
            {doctors.length === 0 && !busy && !appointment && <div className="suggestions">
              <span>TRY ASKING</span>
              <button onClick={() => void search("I'm looking for a cardiologist")}>A cardiologist <span>↗</span></button>
              <button onClick={() => void search("Find a dermatologist")}>A dermatologist <span>↗</span></button>
            </div>}
            <form className="composer" onSubmit={(event) => { event.preventDefault(); void search(message); setMessage(""); }}>
              <input value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Tell me what kind of care you need…" aria-label="Message Carewell" />
              <button type="submit" disabled={!message.trim() || busy} aria-label="Send message">↑</button>
            </form>
            <div className="composer-foot"><span><span className="sparkle">✧</span> Thoughtful care, one step at a time.</span><span>LOCAL DEMO · SEEDED DATA</span></div>
          </div>
        </section>
      </section>
      <footer className="footer"><span>CAREWELL APPOINTMENT STUDIO</span><span>For demonstration only · Not medical advice</span><span>MADE FOR BETTER DAYS&nbsp; ✳</span></footer>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
