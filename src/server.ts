import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { OpenCode } from "@opencode/client";
import { Service } from "@opencode/client/service";
import {
  A2uiGenerator,
  CatalogConfig,
  FileSystemCatalogProvider,
  InMemoryCatalogProvider,
  validatePayload,
} from "@a2ui/agent";
import { basicCatalog } from "@a2ui/web_core/catalogs/basic/v1";
import { z } from "zod";

const HOST = "127.0.0.1";
const PORT = Number(process.env.AGENT_PORT ?? 3001);
const SERVICE_URL = process.env.MEDICAL_SERVICE_URL ?? "http://127.0.0.1:3000";
const MODEL = {
  providerID: process.env.OPENCODE_PROVIDER ?? "opencode-go",
  id: process.env.OPENCODE_MODEL ?? "gpt-6-luna",
};

const catalog = new InMemoryCatalogProvider(basicCatalog.toJson()).load();
const availabilityCatalog = new FileSystemCatalogProvider(
  fileURLToPath(new URL("../catalog.json", import.meta.url)),
).load();
const availabilityAgent = new A2uiGenerator([new CatalogConfig(availabilityCatalog)]);
const intentSchema = z.object({
  specialty: z.string().nullable().optional(),
  doctorName: z.string().nullable().optional(),
  date: z.string().nullable().optional(),
  availabilityQuery: z.boolean().optional(),
  rangeDays: z.number().int().min(1).max(366).nullable().optional(),
  reason: z.string().nullable().optional(),
  reply: z.string().min(1).max(500).optional(),
});

type Doctor = { id: string; name: string; specialtyId: string; bio: string };
type Specialty = { id: string; name: string; description: string };
type Slot = { startTime: string; endTime: string; available: boolean };
type AvailabilityDay = { date: string; available: boolean; slotCount: number };

async function service<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${SERVICE_URL}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body?.error ?? `Medical service returned ${response.status}`);
  return body as T;
}

async function model(prompt: string): Promise<string> {
  const endpoint = await Service.discover();
  if (!endpoint) throw new Error("OpenCode service is not running. Start OpenCode and retry.");
  const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) });
  const result = await client.generate.text(
    { prompt, model: MODEL },
    { signal: AbortSignal.timeout(90_000) },
  );
  if (typeof result.text !== "string" || !result.text.trim()) throw new Error("OpenCode returned an empty response.");
  return result.text;
}

function parseJson(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}

function toUi(messages: unknown[]) {
  validatePayload([catalog, availabilityCatalog], messages);
  return messages;
}

function doctorPickerUi(doctors: Array<Doctor & { specialty: string }>) {
  const components: Record<string, unknown>[] = [
    { id: "root", component: "Column", children: doctors.map((_, index) => `doctorCard${index}`) },
  ];
  doctors.forEach((doctor, index) => {
    components.push(
      { id: `doctorCard${index}`, component: "Card", child: `doctorContent${index}` },
      {
        id: `doctorContent${index}`,
        component: "Column",
        children: [`doctorName${index}`, `doctorSpecialty${index}`, `doctorBio${index}`, `doctorButton${index}`],
      },
      { id: `doctorName${index}`, component: "Text", text: doctor.name },
      { id: `doctorSpecialty${index}`, component: "Text", text: doctor.specialty, variant: "caption" },
      { id: `doctorBio${index}`, component: "Text", text: doctor.bio, variant: "caption" },
      { id: `doctorButtonLabel${index}`, component: "Text", text: "Choose this clinician" },
      {
        id: `doctorButton${index}`,
        component: "Button",
        child: `doctorButtonLabel${index}`,
        variant: "primary",
        action: { event: { name: "select_doctor", context: { doctorId: doctor.id } } },
      },
    );
  });
  return toUi([{
    version: "1.0",
    createSurface: {
      surfaceId: "doctor-picker",
      catalogId: catalog.id,
      components,
    },
  }]);
}

function localDateAfter(days: number, now = new Date()): string {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function calendarUi(doctor: Doctor & { specialty: string }, days: AvailabilityDay[]) {
  const dateLabel = (value: string) => new Date(`${value}T12:00:00`).toLocaleDateString("en", { month: "short", day: "numeric" });
  const rangeLabel = `${dateLabel(days[0].date)} – ${dateLabel(days[days.length - 1].date)}`;
  return toUi([{
    version: "1.0",
    createSurface: {
      surfaceId: "doctor-availability-calendar",
      catalogId: availabilityCatalog.id,
      components: [{
        id: "root",
        component: "AvailabilityCalendar",
        doctorId: doctor.id,
        doctorName: doctor.name,
        specialty: doctor.specialty,
        rangeLabel,
        days: days.map((day) => ({
          date: day.date,
          dayNumber: Number(day.date.slice(-2)),
          available: day.available,
          slotCount: day.slotCount,
          ...(day.available ? {
            action: {
              event: {
                name: "select_calendar_date",
                context: { doctorId: doctor.id, date: day.date },
              },
            },
          } : {}),
        })),
      }],
    },
  }]);
}

async function compileCalendarExpress(
  doctor: Doctor & { specialty: string },
  days: AvailabilityDay[],
): Promise<{ messages: unknown[]; expressOutput: string | null; expressError: string | null }> {
  const rangeLabel = `${new Date(`${days[0].date}T12:00:00`).toLocaleDateString("en", { month: "short", day: "numeric" })} – ${new Date(`${days[days.length - 1].date}T12:00:00`).toLocaleDateString("en", { month: "short", day: "numeric" })}`;
  let expressOutput: string | null = null;
  try {
    const processor = availabilityAgent.createProcessor({
      supportedCatalogIds: [availabilityCatalog.id],
    });
    expressOutput = await model([
      "Generate one minimal A2UI Express surface using only the app catalog component AvailabilityCalendar.",
      "Use surface(\"availability\") and assign the component to root using the exact positional signature shown by the catalog instructions (never keyword property names). Use the exact doctor identity and rangeLabel supplied below. Set the final positional days argument to []. The host hydrates days and actions from authoritative REST results. Do not invent slot counts, dates, or actions. Do not use any other component, functions, or catalogs.",
      `Grounded component inputs: ${JSON.stringify({
        doctorId: doctor.id,
        doctorName: doctor.name,
        specialty: doctor.specialty,
        rangeLabel,
      })}`,
      processor.promptSnippet,
    ].join("\n\n"));
    const parts = processor.parseResponse(expressOutput);
    const compiledMessages = parts
      .filter((part) => part.type === "a2ui")
      .flatMap((part) => part.a2ui) as Array<Record<string, any>>;
    if (compiledMessages.length !== 1) {
      throw new Error("Expected one compiled A2UI surface from Express.");
    }
    const compiledSurface = compiledMessages[0].createSurface;
    const compiledComponents = compiledSurface?.components;
    if (
      compiledSurface?.catalogId !== availabilityCatalog.id ||
      !Array.isArray(compiledComponents) ||
      compiledComponents.length !== 1 ||
      compiledComponents[0]?.id !== "root" ||
      compiledComponents[0]?.component !== "AvailabilityCalendar"
    ) {
      throw new Error("Express output must compile to one root AvailabilityCalendar component.");
    }

    // Keep the compiled component/surface structure but deterministically replace
    // every property that could affect domain facts or renderer actions.
    const hydrated = {
      version: "1.0",
      createSurface: {
        surfaceId: "doctor-availability-calendar",
        catalogId: availabilityCatalog.id,
        components: [{
          id: compiledComponents[0].id,
          component: compiledComponents[0].component,
          doctorId: doctor.id,
          doctorName: doctor.name,
          specialty: doctor.specialty,
          rangeLabel,
          days: days.map((day) => ({
            date: day.date,
            dayNumber: Number(day.date.slice(-2)),
            available: day.available,
            slotCount: day.slotCount,
            ...(day.available ? {
              action: {
                event: {
                  name: "select_calendar_date",
                  context: { doctorId: doctor.id, date: day.date },
                },
              },
            } : {}),
          })),
        }],
      },
    };
    return { messages: toUi([hydrated]), expressOutput, expressError: null };
  } catch (error) {
    return {
      messages: calendarUi(doctor, days),
      expressOutput,
      expressError: error instanceof Error ? error.message : "Unknown Express compilation error.",
    };
  }
}

function json(res: import("node:http").ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "http://127.0.0.1:5173" });
  res.end(JSON.stringify(data));
}

async function readBody(req: import("node:http").IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString() || "{}");
}

const server = createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "http://127.0.0.1:5173",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "content-type",
    });
    return res.end();
  }
  try {
    const url = new URL(req.url ?? "/", `http://${HOST}:${PORT}`);
    if (req.method === "GET" && url.pathname === "/api/health") {
      return json(res, 200, { ok: true, model: `${MODEL.providerID}/${MODEL.id}` });
    }
    if (req.method === "POST" && url.pathname === "/api/chat") {
      const { message, date, history } = await readBody(req);
      if (typeof message !== "string" || !message.trim() || message.length > 1000) {
        return json(res, 400, { error: "Enter a message under 1,000 characters." });
      }
      const [doctors, specialties] = await Promise.all([
        service<Doctor[]>("/api/doctors"),
        service<Specialty[]>("/api/specialties"),
      ]);
      const intentText = await model([
        "Extract a medical appointment search intent from the user's latest message. Do not diagnose or recommend urgent care.",
        "Return only JSON with keys specialty, doctorName, date, availabilityQuery, rangeDays, reason, reply; use null when unknown. date must be YYYY-MM-DD if stated. For a request asking which dates a named doctor is available, set availabilityQuery=true and rangeDays to the requested length in DAYS (for example, next 2 weeks = 14). Otherwise availabilityQuery=false. specialty should be a specialty name. Keep reply conversational and brief.",
        `Specialties: ${specialties.map((s) => s.name).join(", ")}`,
        `Doctors: ${doctors.map((d) => d.name).join(", ")}`,
        `Today's date: ${new Date().toISOString().slice(0, 10)}`,
        `Recent conversation: ${JSON.stringify(Array.isArray(history) ? history.slice(-8) : [])}`,
        `Latest user message: ${message.trim()}`,
      ].join("\n"));
      const intent = intentSchema.parse(parseJson(intentText));
      const q = (intent.specialty ?? "").toLowerCase();
      const normalizeName = (value: string) => value.toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
      const name = normalizeName(intent.doctorName ?? "");
      const explicitDoctor = doctors.find((doctor) => normalizeName(message).includes(normalizeName(doctor.name)));
      const specialtyIds = new Set(specialties.filter((s) => s.name.toLowerCase().includes(q) || q.includes(s.name.toLowerCase())).map((s) => s.id));
      const matching = doctors.filter((d) =>
        (!q || specialtyIds.has(d.specialtyId)) &&
        (!name || normalizeName(d.name).includes(name) || name.includes(normalizeName(d.name))),
      );
      const resultDoctors = matching.length ? matching.slice(0, 5).map((d) => ({
        ...d,
        specialty: specialties.find((s) => s.id === d.specialtyId)?.name ?? "Specialist",
      })) : [];
      const requestedRangeDays = Math.min(14, intent.rangeDays ?? 14);
      const asksForCalendar = Boolean(intent.availabilityQuery || (explicitDoctor && /\b(available dates|availability|open dates|available days|which dates|what dates)\b/i.test(message)));
      const calendarDoctor = asksForCalendar
        ? explicitDoctor ?? (name ? doctors.find((doctor) => normalizeName(doctor.name).includes(name) || name.includes(normalizeName(doctor.name))) : undefined)
        : undefined;
      if (calendarDoctor) {
        const calendarSpecialty = specialties.find((specialty) => specialty.id === calendarDoctor.specialtyId)?.name ?? "Specialist";
        const doctorWithSpecialty = { ...calendarDoctor, specialty: calendarSpecialty };
        const dates = Array.from({ length: requestedRangeDays }, (_, offset) => localDateAfter(offset));
        const calendar = await Promise.all(dates.map(async (date): Promise<AvailabilityDay> => {
          const slots = await service<Slot[]>(`/api/doctors/${encodeURIComponent(calendarDoctor.id)}/slots?date=${encodeURIComponent(date)}`);
          const slotCount = slots.filter((slot) => slot.available).length;
          return { date, available: slotCount > 0, slotCount };
        }));
        const compiled = await compileCalendarExpress(doctorWithSpecialty, calendar);
        return json(res, 200, {
          reply: `Choose an available date to see its appointment times. Dates marked “No times” are unavailable.`,
          doctors: [doctorWithSpecialty],
          date: null,
          calendar: { doctor: doctorWithSpecialty, days: calendar },
          a2ui: compiled.messages,
          modelOutput: intentText,
          expressOutput: compiled.expressOutput,
          expressError: compiled.expressError,
        });
      }
      const requestedDate = intent.date ?? (typeof date === "string" ? date : null);
      const groundedReply = resultDoctors.length
        ? `${intent.reply ?? "I found a few options."} Choose a clinician to see current available appointment times${requestedDate ? ` for ${requestedDate}` : ""}.`
        : `${intent.reply ?? "I couldn’t find a match yet."} Try a specialty such as cardiology, dermatology, or pediatrics, or search by doctor name.`;
      const messages = doctorPickerUi(resultDoctors);
      return json(res, 200, {
        reply: groundedReply,
        doctors: resultDoctors,
        date: requestedDate,
        a2ui: messages,
        modelOutput: intentText,
        expressOutput: null,
        expressError: null,
      });
    }
    if (req.method === "POST" && url.pathname === "/api/slots") {
      const { doctorId, date } = await readBody(req);
      if (typeof doctorId !== "string" || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return json(res, 400, { error: "Choose a doctor and a valid date." });
      }
      const slots = await service<Slot[]>(`/api/doctors/${encodeURIComponent(doctorId)}/slots?date=${encodeURIComponent(date)}`);
      return json(res, 200, { slots: slots.filter((slot) => slot.available) });
    }
    if (req.method === "POST" && url.pathname === "/api/book") {
      const { doctorId, date, dateTime, reason } = await readBody(req);
      if (typeof doctorId !== "string" || typeof dateTime !== "string" || typeof reason !== "string" || !reason.trim() || reason.trim().length > 180) {
        return json(res, 400, { error: "Select a slot and add a reason for the visit." });
      }
      if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(dateTime))) {
        return json(res, 400, { error: "Choose a valid available appointment time." });
      }
      const slots = await service<Slot[]>(`/api/doctors/${encodeURIComponent(doctorId)}/slots?date=${encodeURIComponent(date)}`);
      if (!slots.some((slot) => slot.available && slot.startTime === dateTime)) {
        return json(res, 409, { error: "That appointment time is no longer available. Choose another slot." });
      }
      // This demo's patient is deliberately fixed to the seeded fixture; the user
      // must explicitly press the confirmation button in the UI before this call.
      const appointment = await service("/api/appointments", {
        method: "POST",
        body: JSON.stringify({ patientId: "pat-1", doctorId, dateTime, reason: reason.trim() }),
      });
      return json(res, 201, { appointment });
    }
    return json(res, 404, { error: "Not found" });
  } catch (error) {
    return json(res, 502, { error: error instanceof Error ? error.message : "The request could not be completed." });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Carewell agent API listening on http://${HOST}:${PORT}`);
});
