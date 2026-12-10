/**
 * What changed since `basis`, the version a person read before the desk
 * answered `409 stale_hash` (RELE-44). Unknown until another version of
 * that unit is on screen: a re-read that failed is not «nothing changed».
 */

import type { UnitView } from "../api/units.js";
import { changedFields, type Change } from "./changed.js";

export function changesSince(
  basis: UnitView | null,
  view: UnitView | null,
): { id: string; value: Change[] } | null {
  if (basis === null || view === null) return null;
  if (view.id !== basis.id || view === basis) return null;
  return { id: view.id, value: changedFields(basis, view) };
}
