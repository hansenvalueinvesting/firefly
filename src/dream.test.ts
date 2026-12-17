import { describe, expect, it } from "vitest";
import { detailsOf, missingDetails } from "./dream.js";

describe("the details a rewrite must keep", () => {
  it("are numbers, dates, prices, codes, links and names", () => {
    const details = detailsOf("On 2026-03-04 Tomas said the CW-400 costs £1,850. See [[price-list]]. It ships from Gdańsk.");
    for (const kept of ["2026-03-04", "tomas", "cw-400", "£1,850", "[[price-list]]", "gdańsk"]) expect(details).toContain(kept);
    // A word that only opens a sentence is not a name.
    expect(details).not.toContain("see");
    expect(details).not.toContain("it");
    expect(details).not.toContain("on");
  });

  it("names what a shorter version left out, whatever its case or order", () => {
    const before = "Lintek quoted 14 weeks on 2026-05-02. Grace Lin is the contact.";
    expect(missingDetails(before, "Contact: Grace Lin. Quote from LINTEK, 2026-05-02: 14 weeks.")).toEqual([]);
    expect(missingDetails(before, "Lintek quoted 14 weeks.").sort()).toEqual(["2026-05-02", "grace", "lin"]);
  });
});
