import { describe, expect, it } from "vitest";
import { parseOriginList } from "@/lib/origins";

/**
 * The shape a configured origin list arrives in.
 *
 * Whatever somebody types into an environment file — with spaces, with a
 * trailing comma, with or without a scheme — has to come out as origins the
 * auth endpoints can compare against a request's `Origin` header. A hostname
 * that stayed a hostname would simply never match, and the symptom is a login
 * page that refuses a deployment for no visible reason.
 */

describe("a configured list of origins", () => {
  it("is empty when nothing is configured", () => {
    expect(parseOriginList(undefined)).toEqual([]);
    expect(parseOriginList("")).toEqual([]);
  });

  it("reads a bare hostname as https, which is how a second name is served", () => {
    expect(parseOriginList("mbcap.plusstudio.vn")).toEqual(["https://mbcap.plusstudio.vn"]);
  });

  it("leaves a scheme alone once it is written", () => {
    expect(parseOriginList("http://staging.local:3000")).toEqual(["http://staging.local:3000"]);
  });

  it("survives the spacing and trailing commas of a hand-edited file", () => {
    expect(parseOriginList(" a.example.com , https://b.example.com ,")).toEqual([
      "https://a.example.com",
      "https://b.example.com",
    ]);
  });
});
