# Carewell Appointment Studio (`a2ui-demo`)

See how an AI chat turns a scheduling question into an interactive calendar with A2UI.

Carewell uses [OpenCode](https://opencode.ai/) to interpret appointment requests and generate [A2UI Express](https://a2ui.org/concepts/inference-formats/) for a custom calendar. The React app lets you compare the exact model response with the JSON the renderer receives. Live availability comes from the seeded [medical appointment demo](https://github.com/bicatu/mcp-skills-demo).

> This is a local demo. Bookings use the sample patient `pat-1` and reset when the medical service restarts. Use fictional data in chat and booking forms.

```mermaid
flowchart LR
    Chat["React chat & A2UI renderer<br/>:5173"] <-->|"Chat, A2UI messages, date selections"| Agent["TypeScript agent & A2UI SDK<br/>:3001"]
    Agent <-->|"Search intent & Express"| Model["Authenticated OpenCode service"]
    Agent <-->|"Doctors, live slots & bookings"| Medical["Medical REST service<br/>:3000"]
```

## Quick start

You’ll need Git, Node.js **22.12+**, npm, and an [OpenCode v2 installation](https://opencode.ai/docs/) connected to a chat model. Start OpenCode so its authenticated local service is available. The default model is `opencode-go/gpt-6-luna`; see [Configuration](#configuration) if you use a different provider or model. No Gemini key is needed.

```bash
git clone https://github.com/bicatu/a2ui-demo.git
cd a2ui-demo
git clone https://github.com/bicatu/mcp-skills-demo.git medical-service
npm ci
npm ci --prefix medical-service
```

Run these commands in three separate terminals from the project directory:

| Command | Process | Local address |
| --- | --- | --- |
| `npm run dev:medical` | Medical REST service | `http://127.0.0.1:3000` |
| `npm run dev:agent` | Chat agent API | `http://127.0.0.1:3001` |
| `npm run dev` | React frontend | `http://127.0.0.1:5173` |

Open [Carewell](http://127.0.0.1:5173). The chat should greet you and offer sample searches.

## Try the calendar

1. Ask: **“What are the available dates within the next 2 weeks for Dr Elena Rodriguez?”**
2. Select a day with openings to load appointment times. Choose a time, enter a fictional reason, and confirm if you want to test booking.
3. Expand **Inspect model & A2UI output** under the reply. It shows the raw search intent, the raw Express response, and the compiled A2UI wire JSON.

Here’s an example of the Express response (the date range changes with the request):

```text
<a2ui>
surface("availability")
root = AvailabilityCalendar("doc-3", "Dr. Elena Rodriguez", "Cardiology", "Dec 2 – Dec 15", [])
</a2ui>
```

The empty `[]` is intentional: after compiling the Express response, the agent fills in days, slot counts, and date-selection actions from the medical service. If Express generation or compilation fails, the inspector reports the error and the app displays a server-built calendar.

For the doctor-card flow, try **“Find a cardiologist.”** The results use the [A2UI Basic Catalog](https://a2ui.org/specification/v1.0-basic-catalog-implementation-guide/).

## Where to look in the code

| File | What it shows |
| --- | --- |
| [`catalog.json`](catalog.json) | The project’s A2UI v1.0 schema for `AvailabilityCalendar` |
| [`src/server.ts`](src/server.ts) | OpenCode calls, Express compilation, live availability, and booking |
| [`src/availability-calendar.tsx`](src/availability-calendar.tsx) | The custom React calendar and its date-selection action |
| [`src/main.tsx`](src/main.tsx) | Chat, A2UI rendering, output inspector, and booking confirmation |

## Configuration

| Variable | Default | Where to set it |
| --- | --- | --- |
| `OPENCODE_PROVIDER` | `opencode-go` | Agent |
| `OPENCODE_MODEL` | `gpt-6-luna` | Agent |
| `MEDICAL_SERVICE_URL` | `http://127.0.0.1:3000` | Agent; update if you change the medical service port |
| `PORT` | `3000` | Medical service |
| `AGENT_PORT` | `3001` | Agent and frontend; use the same value for both |

For example, if you have OpenCode Go and want to use MiniMax:

```bash
OPENCODE_PROVIDER=opencode-go OPENCODE_MODEL=minimax-m3.1-flash npm run dev:agent
```

## Checks

```bash
npm run typecheck
npm run build
```

## License

This demo does not declare a license. See the [upstream repository](https://github.com/bicatu/mcp-skills-demo) for the separately cloned medical service.
