import { OpenHiggsfieldApp } from "@/studio/openhiggsfield-app";

/* The open-higgsfield studio, ported into the Vite app: the full-screen
   canvas, the composer, the gallery, the viewer and the providers card.
   This is the main entry point of the app at `/`. */
export default function Studio() {
  return <OpenHiggsfieldApp />;
}
