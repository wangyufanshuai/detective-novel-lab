"use client";
import type { ControlPlace, ControlResident } from "./control-types";
import styles from "./control.module.css";

/** Plain 2D plan of Riverbend. World y grows northward, so SVG y is -y. Land and
 * bridge extents follow lib/riverbend-navigation.ts. */
const NORTH = { minY: -12, maxY: 28 }, SOUTH = { minY: -27.1, maxY: -19.5 };
const BRIDGE = { minX: -1.3, minY: -20.2, maxX: 4.3, maxY: -11.3 };
const BOUNDS = { minX: -36, maxX: 36 };

export type Highlight = { placeId: string | null; actorIds: string[] } | null;

export function ControlMap({ places, residents, selected, highlight, onSelect }: {
  places: ControlPlace[]; residents: ControlResident[]; selected: string | null; highlight: Highlight;
  onSelect: (residentId: string) => void;
}) {
  const width = BOUNDS.maxX - BOUNDS.minX;
  return <svg className={styles.map} viewBox="-37 -29 74 57" role="img" aria-label="河湾平面图" data-testid="control-map">
    <rect className={styles.river} x={-37} y={-29} width={74} height={57} />
    <rect className={styles.land} x={BOUNDS.minX} y={-NORTH.maxY} width={width} height={NORTH.maxY - NORTH.minY} rx={1.5} />
    <rect className={styles.land} x={BOUNDS.minX} y={-SOUTH.maxY} width={width} height={SOUTH.maxY - SOUTH.minY} rx={1.5} />
    <rect className={styles.bridge} x={BRIDGE.minX} y={-BRIDGE.maxY} width={BRIDGE.maxX - BRIDGE.minX} height={BRIDGE.maxY - BRIDGE.minY} />
    <text className={styles.riverLabel} x={-30} y={16.4}>河</text>
    {places.map(place => {
      const lit = highlight?.placeId === place.id;
      return <g key={place.id} data-place={place.id} className={`${styles.place} ${styles[`place_${place.kind}`]} ${lit ? styles.lit : ""}`}>
        <rect x={place.x - 3.4} y={-place.y - 2.4} width={6.8} height={4.8} rx={.6} />
        <text x={place.x} y={-place.y + 4.1}>{place.name}</text>
      </g>;
    })}
    {residents.map(resident => {
      const active = resident.id === selected, lit = highlight?.actorIds.includes(resident.id);
      return <g key={resident.id} data-resident={resident.id} role="button" tabIndex={0} aria-label={`${resident.name}，${resident.activity}`}
        className={`${styles.dot} ${active ? styles.dotActive : ""} ${lit ? styles.lit : ""}`}
        style={{ transform: `translate(${resident.x}px, ${-resident.y}px)` }}
        onClick={() => onSelect(resident.id)}
        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(resident.id); } }}>
        <title>{`${resident.name} · ${resident.role}`}</title>
        <circle r={1.15} />
        <text y={.42}>{resident.name.slice(0, 1)}</text>
        <text className={styles.dotName} y={-1.7}>{resident.name}</text>
      </g>;
    })}
  </svg>;
}
