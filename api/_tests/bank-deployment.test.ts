/** Where a bank's client data is kept: asked by one admin, approved by another, and not once it has clients. */
import { describe, it, expect } from "vitest";
import { buildRequest } from "../institutions.js";
import { describeChange, snapshot } from "../_lib/change.js";
import { fakePortal } from "./admin-harness.js";

const INST = "33333333-3333-4333-8333-333333333333";
const base = { op: "institution.set_deployment", institution_id: INST, institution_name: "ABSA", reason: "Agreed in the contract" };
const portal = (over: object = {}) => fakePortal({ "institutions.list": [{ institution_id: INST, name: "ABSA", active_members: 2, entitlements: [], deployment_model: "saas", client_records: 0, ...over }] }) as any;
const args = (deployment_model: string) => buildRequest({ ...base, deployment_model }).args;

describe("institution.set_deployment", () => {
  it("takes with Ficium or on-premise only, one at a time for a bank", () => {
    for (const wrong of [undefined, "paas", "cloud"]) expect(() => buildRequest({ ...base, deployment_model: wrong })).toThrow("deployment_model");
    expect(buildRequest({ ...base, deployment_model: "on_prem" })).toMatchObject({ key: `${INST}:deployment`, label: "ABSA: on-premise",
      args: { institution_id: INST, deployment_model: "on_prem", reason: base.reason } });
  });

  it("shows the approver what it means", async () => {
    const { change } = await describeChange(base.op, args("on_prem"), portal(), "tok");
    expect(change.rows[0]).toEqual({ field: "Client data", before: "By Ficium", after: "In the bank's own database" });
    expect(change.rows[2]!.after).toContain("can't bid before that");
    const back = await describeChange(base.op, args("saas"), portal({ deployment_model: "on_prem" }), "tok");
    expect(back.change.rows[0]!.after).toBe("By Ficium");
  });

  it.each([[{ client_records: 3 }, "3 client records"], [{ deployment_model: "on_prem" }, "already runs that way"]])("refuses %j", async (over, msg) => {
    await expect(describeChange(base.op, args("on_prem"), portal(over), "tok")).rejects.toThrow(msg as string);
  });

  it("a first client between asking and approving changes what the approver agreed to", async () => {
    const asked = await snapshot(base.op, args("on_prem"), portal(), "tok");
    expect(await snapshot(base.op, args("on_prem"), portal({ client_records: 1 }), "tok")).not.toEqual(asked);
  });
});
