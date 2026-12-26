import { Link } from "react-router";
import { sharedArtwork } from "../lib/motion";
import { paths } from "../lib/routes";
import type { ArtistCard } from "../lib/types";
import { Artwork } from "./Artwork";

/** Artists as a responsive grid of round photos (search results); each opens the artist's page. */
export function ArtistGrid({ artists }: { artists: ArtistCard[] }) {
  return (
    <ul className="grid grid-cols-2 gap-x-3 gap-y-5 px-2 sm:grid-cols-3 md:px-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
      {artists.map((a) => (
        <li key={a.id}>
          <Link
            to={paths.artist(a.id)}
            state={{ name: a.name, art: a.art, thumb: a.thumb }}
            className="group flex flex-col items-center gap-2 text-center transition-transform duration-200 ease-out-expo active:scale-[0.98]"
          >
            <Artwork
              src={a.art}
              fallback={a.thumb}
              layoutId={sharedArtwork("artist", a.id)}
              className="aspect-square w-full rounded-full"
            />
            <span className="w-full min-w-0">
              <span className="block truncate text-sm font-semibold">{a.name}</span>
              {a.info && <span className="block truncate text-xs text-fg-2">{a.info}</span>}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
