import { describe, expect, it } from "vitest";
import { foldForSearch, matchesSearch } from "@/lib/search-fold";

describe("searching for a person by name", () => {
  it("ignores case and the marks on Vietnamese letters", () => {
    expect(foldForSearch("Nguyễn Thị Ngọc Ánh")).toBe("nguyen thi ngoc anh");
    expect(foldForSearch("ĐỨC")).toBe("duc");
  });

  it("finds a name from any of its words, in any order", () => {
    expect(matchesSearch("Nguyễn Thị Ngọc Ánh", "ngoc")).toBe(true);
    expect(matchesSearch("Nguyễn Thị Ngọc Ánh", "anh nguyen")).toBe(true);
    expect(matchesSearch("Trần Đức", "duc")).toBe(true);
  });

  it("needs every word it is given", () => {
    expect(matchesSearch("Nguyễn Thị Ngọc Ánh", "ngoc minh")).toBe(false);
  });

  it("finds everything when nothing is searched for", () => {
    expect(matchesSearch("Ai cũng được", "   ")).toBe(true);
  });
});
