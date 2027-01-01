import { expect, it } from "vitest";
import { photosOf, withPhotos } from "./Photos";

it("the first photo stands for the offer, and the order is the writer's", () => {
  const list = ["a", "b", "c"].map((image) => ({ image }));
  const d = withPhotos(list);
  expect(d).toEqual({ image: "a", alt: null, more: [{ image: "b" }, { image: "c" }] });
  expect(photosOf(d).map((p) => p.image)).toEqual(["a", "b", "c"]);
  expect(withPhotos([list[1]!])).toEqual({ image: "b", alt: null, more: null });
  expect(withPhotos([])).toEqual({ image: null, alt: null, more: null, video: null });
});
