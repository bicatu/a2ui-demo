import React, { useState } from "react";
import { createComponentImplementation } from "@a2ui/react";
import { Catalog } from "@a2ui/web_core/catalog";
import availabilityCatalogDocument from "../catalog.json";

type CalendarDay = {
  date: string;
  dayNumber: number;
  available: boolean;
  slotCount: number;
  action?: () => void;
};

type AvailabilityCalendarProps = {
  doctorId: string;
  doctorName: string;
  specialty: string;
  rangeLabel: string;
  days: CalendarDay[];
};

function localDate(value: string): Date {
  return new Date(`${value}T12:00:00`);
}

function fullDate(value: string): string {
  return new Intl.DateTimeFormat("en", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(localDate(value));
}

function CalendarWidget({ doctorName, specialty, rangeLabel, days }: AvailabilityCalendarProps) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const firstWeekday = days.length ? localDate(days[0].date).getDay() : 0;
  const cells: (CalendarDay | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...days,
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, index) =>
    cells.slice(index * 7, index * 7 + 7),
  );
  const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  return (
    <section className="carewell-calendar" aria-label={`Availability calendar for ${doctorName}`}>
      <header className="carewell-calendar-heading">
        <div>
          <h3>{doctorName}</h3>
          <p>{specialty}</p>
        </div>
        <span className="carewell-calendar-range">{rangeLabel}</span>
      </header>
      <div className="carewell-calendar-grid" role="grid" aria-label={`${rangeLabel}, ${doctorName}`}>
        <div className="carewell-calendar-week" role="row">
          {weekdays.map((weekday) => (
            <div className="carewell-calendar-weekday" role="columnheader" key={weekday} aria-label={weekday}>
              <span aria-hidden="true">{weekday.slice(0, 3)}</span>
            </div>
          ))}
        </div>
        <div className="carewell-calendar-weeks" role="rowgroup">
          {weeks.map((week, weekIndex) => (
            <div className="carewell-calendar-week" role="row" key={weekIndex}>
              {week.map((day, dayIndex) => {
                if (!day) {
                  return <div className="carewell-calendar-cell is-empty" role="gridcell" aria-hidden="true" key={dayIndex} />;
                }
                const label = fullDate(day.date);
                const isSelected = selectedDate === day.date;
                return (
                  <div
                    className={`carewell-calendar-cell ${day.available ? "is-available" : "is-unavailable"} ${isSelected ? "is-selected" : ""}`}
                    role="gridcell"
                    aria-label={`${label}: ${day.available ? `${day.slotCount} appointment ${day.slotCount === 1 ? "time" : "times"} available` : "no availability"}`}
                    key={day.date}
                  >
                    <span className="carewell-calendar-day-number" aria-hidden="true">{day.dayNumber}</span>
                    {day.available && day.action ? (
                      <button
                        className="carewell-calendar-select"
                        type="button"
                        aria-label={`Select ${label}; ${day.slotCount} appointment ${day.slotCount === 1 ? "time" : "times"} available`}
                        aria-pressed={isSelected}
                        onClick={() => {
                          setSelectedDate(day.date);
                          day.action?.();
                        }}
                      >
                        <span className="calendar-status-icon" aria-hidden="true">✓</span>
                        <span>{day.slotCount} {day.slotCount === 1 ? "time" : "times"}</span>
                      </button>
                    ) : (
                      <span className="carewell-calendar-unavailable" aria-label="No times available">
                        <span aria-hidden="true">—</span>
                        <span>No times</span>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <p className="carewell-calendar-legend">
        <span><i className="legend-available" /> Select a date with available times to continue</span>
        <span><i className="legend-unavailable" /> No appointments available</span>
      </p>
    </section>
  );
}

const catalog = Catalog.fromJson(availabilityCatalogDocument);
const availabilityCalendarApi = catalog.components.get("AvailabilityCalendar");
if (!availabilityCalendarApi) {
  throw new Error("catalog.json must define AvailabilityCalendar.");
}

const AvailabilityCalendar = createComponentImplementation(
  availabilityCalendarApi,
  ({ props }) => {
    const calendar = props as unknown as AvailabilityCalendarProps;
    return <CalendarWidget key={`${calendar.doctorId}:${calendar.rangeLabel}`} {...calendar} />;
  },
);

export const availabilityCalendarCatalog = catalog.withEntries([AvailabilityCalendar], []);
