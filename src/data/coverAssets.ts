import coverArchitectureLight from '../assets/images/cover_architecture_light_1795673165390.jpg';
import coverBuckwheatMoonlight from '../assets/images/cover_buckwheat_moonlight_1795673163961.jpg';
import coverCamelliaSpring from '../assets/images/cover_camellia_spring_1795673163531.jpg';
import coverLittlePrince from '../assets/images/cover_little_prince_1795673165572.jpg';
import coverStarryNight from '../assets/images/cover_starry_night_poetry_1795673163900.jpg';

/**
 * Static ES imports so Vite bundles (with relative paths) or inlines (in standalone HTML)
 * all curated book covers cleanly for offline/local execution without breaking Node tests.
 */
export const BUNDLED_COVERS: Record<string, string> = {
  'book-starry-night': coverStarryNight,
  'book-camellia-spring': coverCamelliaSpring,
  'book-buckwheat': coverBuckwheatMoonlight,
  'book-little-prince': coverLittlePrince,
  'book-architecture-light': coverArchitectureLight,
};
