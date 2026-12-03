import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { codeFrom, appliesText, CODE, TypeForm } from "./DocTypes";

const apiFetch = vi.fn();
vi.mock("../auth/client", () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a), claims: () => ({ email: "kj@ficium.net" }) }));
import { uploadForBank } from "./api";

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

describe("Required documents: helpers and form", () => {
  it("makes a valid code from a name", () => {
    expect(codeFrom("Board resolution (2026)")).toBe("board_resolution_2026");
    expect(codeFrom("  AML/CFT Policy ")).toBe("aml_cft_policy");
    expect(CODE.test(codeFrom("2026 accounts"))).toBe(true);
  });

  it("says who a document applies to in words", () => {
    expect(appliesText(null)).toBe("Every bank");
    expect(appliesText(["commercial_bank", "fintech"])).toBe("Commercial banks, Fintechs");
  });

  it("a new type asks for the code; a change shows Retired, never the code", () => {
    const add = renderToStaticMarkup(<TypeForm t={null} taken={[]} onCancel={() => undefined} onDone={() => undefined} />);
    expect(add).toContain("Code (cannot change later)"); expect(add).not.toContain("Retired:");
    const change = renderToStaticMarkup(<TypeForm t={{ id: "1", code: "aml_policy", label: "AML/CFT Policy", description: null,
      is_mandatory: true, applies_to: null, sort_order: 5, retired_at: null, documents: 3 }} taken={[]} onCancel={() => undefined} onDone={() => undefined} />);
    expect(change).toContain("Change “AML/CFT Policy”"); expect(change).toContain("Retired:"); expect(change).not.toContain("Code (cannot");
  });
});

describe("Uploading a bank's document", () => {
  const file = new File([new Uint8Array([37, 80, 68, 70])], "resolution.pdf", { type: "application/pdf" });

  it("link, then the file straight to storage, then the record", async () => {
    apiFetch.mockReset().mockResolvedValueOnce(ok({ upload_url: "https://store/u?t=1", storage_path: "b/staff/t/x.pdf" }))
      .mockResolvedValueOnce(ok({ result: { status: "pending" } }));
    const put = vi.fn(async () => ({ ok: true, status: 200 })) as unknown as typeof fetch;
    await uploadForBank("bank", "type", file, "2027-12-31", put);
    expect((put as any).mock.calls[0][0]).toBe("https://store/u?t=1");
    expect((put as any).mock.calls[0][1]).toMatchObject({ method: "PUT", headers: { "Content-Type": "application/pdf" } });
    expect(JSON.parse(apiFetch.mock.calls[1][1].body)).toMatchObject({ action: "upload_register", storage_path: "b/staff/t/x.pdf", expiry_date: "2027-12-31" });
  });

  it("nothing is recorded when the file does not reach storage", async () => {
    apiFetch.mockReset().mockResolvedValueOnce(ok({ upload_url: "https://store/u", storage_path: "p" }));
    const put = vi.fn(async () => ({ ok: false, status: 403 })) as unknown as typeof fetch;
    await expect(uploadForBank("bank", "type", file, "", put)).rejects.toThrow("Nothing was recorded");
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it("refuses other file types before asking for a link", async () => {
    apiFetch.mockReset();
    await expect(uploadForBank("bank", "type", new File(["x"], "x.exe", { type: "application/x-msdownload" }), "")).rejects.toThrow("PDF, PNG or JPEG");
    expect(apiFetch).not.toHaveBeenCalled();
  });
});
