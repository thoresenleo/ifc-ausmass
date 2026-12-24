// SPDX-License-Identifier: MIT
// Positions: which groups of elements are billed how.
import { groupElements, groupTitle } from "./measure.js";
import { RULES, RULES_FOR, defaultRule } from "./rules.js";

const lgFor = (group, rule) => {
  const text = `${group.material} ${group.typeName}`.toLowerCase();
  if (group.kind !== "piece" && group.kind !== "space") {
    if (rule === "v010" || (rule === "vnet" && /beton/.test(text))) return "07";
    if (/gipskarton|gkb|ständerwand|trockenbau/.test(text)) return "39";
    if (/ziegel|mauerwerk|porenbeton|kalksand|brick/.test(text)) return "08";
    if (/holz|timber|wood|bsh|clt|kvh/.test(text)) return "36";
  }
  return "90";
};

/** Next free number in the group, for example 08.01.03 */
export function nextNumber(positions, lg) {
  for (let ulg = 1; ulg < 100; ulg++) for (let n = 1; n < 100; n++) {
    const nr = `${lg}.${String(ulg).padStart(2, "0")}.${String(n).padStart(2, "0")}`;
    if (!positions.some((p) => p.nr === nr)) return nr;
  }
  return "";
}

let counter = 0;
export function newPosition(positions, group, rule = defaultRule(group), title = groupTitle(group), lg = lgFor(group, rule)) {
  return { id: `p${++counter}`, nr: nextNumber(positions, lg), title, groups: [group.key], rule, limit: RULES[rule].custom ? 2.5 : null, sides: "large" };
}

/** One position for every group that can be measured. Unclassified things stay open on purpose. */
export function suggest(groups) {
  const positions = [];
  for (const g of groups) if (g.kind !== "other" && RULES_FOR[g.kind]) positions.push(newPosition(positions, g));
  return positions;
}

export { groupElements, groupTitle };
