import type { UnitConfig, VillageWithTroops } from "tribal-planner-shared";
import { UNIT_LABELS } from "tribal-planner-shared";

interface Props {
  villages: VillageWithTroops[];
  units: UnitConfig[];
}

/** Read-only reference of own villages and their home troop counts. */
export function VillageList({ villages, units }: Props) {
  const sorted = [...villages].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="villages-ref">
      <h2>Villages</h2>
      <table className="villages">
        <thead>
          <tr>
            <th>Village</th>
            <th>Coords</th>
            {units.map((u) => (
              <th key={u.unit} className="unit-col">
                {UNIT_LABELS[u.unit]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((v) => (
            <tr key={v.id}>
              <td>{v.name}</td>
              <td>
                {v.x}|{v.y}
              </td>
              {units.map((u) => {
                const c = v.troops[u.unit] ?? 0;
                return (
                  <td key={u.unit} className={c === 0 ? "zero num" : "num"}>
                    {c}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
