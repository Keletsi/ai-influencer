import type { ReactNode } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clapperboard,
  Cloud,
  CreditCard,
  Database,
  ExternalLink,
  Film,
  Github,
  HelpCircle,
  Image as ImageIcon,
  KeyRound,
  Music2,
  RefreshCw,
  Rocket,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
  Video,
  Wand2,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router-dom";

import { AppFooter } from "@/components/layout/AppFooter";
import { AppHeader } from "@/components/layout/AppHeader";

const CONTENTS = [
  { id: "start", label: "Start here" },
  { id: "studio", label: "Studio" },
  { id: "motion", label: "Motion transfer" },
  { id: "sound", label: "Sound Studio" },
  { id: "credits", label: "Credits" },
  { id: "lifecycle", label: "Generation lifecycle" },
  { id: "architecture", label: "Under the hood" },
  { id: "media", label: "Media & edits" },
  { id: "security", label: "Security" },
  { id: "faq", label: "Troubleshooting" },
];

const FAQ = [
  {
    q: "Why is the Generate button disabled?",
    a: "A prompt is required. Video modes may also need a start frame or a source clip. If the button is enabled but the run is refused, check your ZAR balance and the provider key status in the header.",
  },
  {
    q: "Do I need my own OpenRouter key?",
    a: "No. Members use the deployment's server key. Only the configured administrator can add a browser-held key, and it is optional.",
  },
  {
    q: "What happens when a run fails?",
    a: "The credit hold is refunded, the job is marked failed, and the provider's message is shown. Retry with a supported model, a shorter clip or simpler settings.",
  },
  {
    q: "Why does a video edit reject my clip?",
    a: "Video edits need a source clip of 4–30 seconds and a public HTTPS URL. Seedance edits inherit the source ratio and duration; the composer hides those controls. For production clip editing use Studio → Video → Video. Localhost needs an HTTPS tunnel.",
  },
  {
    q: "Why do faces, hands or text drift?",
    a: "Video models approximate motion and pixels. One subject, a short steady clip and a lower motion strength reduce drift. Exact on-screen text is still safer to add in post-production.",
  },
  {
    q: "Where are my results?",
    a: "Every completed run appears in the gallery and browser history. The server run log can restore a finished result that never reached browser history; each run is identified by a request ID.",
  },
  {
    q: "What does the ZAR estimate mean?",
    a: "It is a hold based on the selected model and duration. The provider's actual USD cost settles at USD_TO_ZAR. A failed run refunds the hold. Admin runs are free.",
  },
  {
    q: "Why can't I open /credits?",
    a: "The credit dashboard is admin-only. Access requires the Google account configured in ADMIN_EMAIL, with an admin profile in Firestore.",
  },
  {
    q: "Is Sound Studio available?",
    a: "The /sound UI is present, but the hosted audio pipeline is deferred: it needs Python and ffmpeg and is not part of the Vercel deployment.",
  },
  {
    q: "Where is the technical architecture?",
    a: "Open the two-page Deployed Structure Map PDF from the link at the top of this guide, or read the README and AUTHENTICATION/CREDITS documents in the repository.",
  },
];

function Section({
  id,
  eyebrow,
  title,
  intro,
  children,
}: {
  id: string;
  eyebrow: string;
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24 border-b border-border pb-12 last:border-0 last:pb-0">
      <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">
        {eyebrow}
      </span>
      <h2 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">{title}</h2>
      {intro ? (
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted-foreground">{intro}</p>
      ) : null}
      <div className="mt-6">{children}</div>
    </section>
  );
}

function InfoCard({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-secondary">
        <Icon className="h-4 w-4 text-primary" />
      </span>
      <h3 className="mt-3 text-sm font-semibold text-foreground">{title}</h3>
      <div className="mt-1 text-sm leading-relaxed text-muted-foreground">{children}</div>
    </div>
  );
}

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-secondary px-1 py-0.5 font-mono text-[11px] text-foreground">
      {children}
    </code>
  );
}

export default function HowItWorks() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <AppHeader active="docs" />

      <main className="flex-1">
        <section className="border-b border-border bg-secondary/40">
          <div className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
            <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
              <div className="max-w-3xl">
                <span className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-background px-3 py-1 text-xs font-medium text-secondary-foreground">
                  <BookOpen className="h-3.5 w-3.5 text-primary" />
                  Application guide
                </span>
                <h1 className="mt-4 text-3xl font-bold tracking-tight text-foreground sm:text-4xl lg:text-5xl">
                  How OpenHiggsfield works
                </h1>
                <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                  A practical map of the studio, motion transfer, Sound Studio,
                  credits and the generation pipeline — what to press, what
                  happens next, and what to do when a run does not land.
                </p>
                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <a
                    href="/docs/OpenHiggsfield-Deployed-Structure-Map.pdf"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                  >
                    Structure map PDF
                    <ExternalLink className="h-4 w-4" />
                  </a>
                  <Link
                    to="/"
                    className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-secondary"
                  >
                    Open the studio
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                  <a
                    href="https://github.com/Keletsi/ai-influencer"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-secondary"
                  >
                    <Github className="h-4 w-4" />
                    Source
                  </a>
                </div>
              </div>

              <div className="grid w-full max-w-sm grid-cols-2 gap-2 text-xs sm:grid-cols-2">
                {[
                  { icon: ImageIcon, label: "Images" },
                  { icon: Video, label: "Video" },
                  { icon: Clapperboard, label: "Motion transfer" },
                  { icon: Music2, label: "Sound Studio" },
                  { icon: CreditCard, label: "Credits" },
                  { icon: ShieldCheck, label: "Google access" },
                ].map((item) => (
                  <span
                    key={item.label}
                    className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 font-medium text-secondary-foreground"
                  >
                    <item.icon className="h-3.5 w-3.5 text-primary" />
                    {item.label}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </section>

        <div className="mx-auto w-full max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
          <div className="grid gap-10 lg:grid-cols-[220px_minmax(0,1fr)]">
            <aside className="hidden lg:block">
              <nav
                aria-label="On this page"
                className="sticky top-24 rounded-xl border border-border bg-card p-4 shadow-sm"
              >
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                  On this page
                </p>
                <ul className="mt-3 space-y-1.5 text-sm">
                  {CONTENTS.map((item) => (
                    <li key={item.id}>
                      <a
                        href={`#${item.id}`}
                        className="block rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                      >
                        {item.label}
                      </a>
                    </li>
                  ))}
                </ul>
                <div className="mt-4 border-t border-border pt-3">
                  <a
                    href="/docs/OpenHiggsfield-Deployed-Structure-Map.pdf"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                  >
                    Open the visual map
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </nav>
            </aside>

            <div className="min-w-0 space-y-12">
              <div className="flex gap-2 overflow-x-auto pb-1 lg:hidden">
                {CONTENTS.map((item) => (
                  <a
                    key={item.id}
                    href={`#${item.id}`}
                    className="shrink-0 rounded-full border border-border bg-background px-3 py-1 text-xs font-medium text-muted-foreground"
                  >
                    {item.label}
                  </a>
                ))}
              </div>

              <Section
                id="start"
                eyebrow="Start here"
                title="Four steps from sign-in to a finished run"
                intro="The app has one account and one balance. Pick the service that matches the job; the studio is the main workspace."
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <InfoCard icon={ShieldCheck} title="1 · Sign in">
                    Use Google. Firebase creates your profile, and the server
                    issues an HTTP-only session cookie.
                  </InfoCard>
                  <InfoCard icon={CreditCard} title="2 · Check your balance">
                    Members start at R0.00; the administrator grants credits at{" "}
                    <Link to="/credits" className="font-medium text-primary hover:underline">
                      /credits
                    </Link>
                    . Admins generate without spending credits.
                  </InfoCard>
                  <InfoCard icon={Clapperboard} title="3 · Pick a service">
                    <Link to="/" className="font-medium text-primary hover:underline">
                      Studio
                    </Link>{" "}
                    for images and video,{" "}
                    <Link to="/motion" className="font-medium text-primary hover:underline">
                      Motion transfer
                    </Link>{" "}
                    for portrait + performance, or{" "}
                    <Link to="/sound" className="font-medium text-primary hover:underline">
                      Sound Studio
                    </Link>
                    .
                  </InfoCard>
                  <InfoCard icon={CheckCircle2} title="4 · Generate and review">
                    Every run appears in the gallery and history. Failed runs
                    refund the hold; completed results can be downloaded or reused.
                  </InfoCard>
                </div>
              </Section>

              <Section
                id="studio"
                eyebrow="Studio"
                title="Images, video and clip edits in one composer"
                intro="The studio at / is the primary workspace. It uses OpenRouter models and the deployment's server key; members never paste a key."
              >
                <div className="grid gap-4 md:grid-cols-3">
                  <InfoCard icon={ImageIcon} title="Image">
                    Text-to-image and reference-guided images. Choose aspect
                    ratio, resolution and output format.
                  </InfoCard>
                  <InfoCard icon={Video} title="Video">
                    Text-to-video and image-to-video. Attach a start frame or
                    reference, set duration and resolution.
                  </InfoCard>
                  <InfoCard icon={Film} title="Video → video">
                    Edit or upscale an existing clip. The source clip becomes the
                    input; the model may inherit its ratio and duration.
                  </InfoCard>
                </div>

                <div className="mt-5 overflow-hidden rounded-xl border border-border bg-card">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-secondary/60 text-xs uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Control</th>
                        <th className="px-4 py-3 font-semibold">What it does</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      <tr>
                        <td className="px-4 py-3 font-medium text-foreground">Prompt</td>
                        <td className="px-4 py-3 text-muted-foreground">
                          Describe the shot, subject, camera and light. A clear
                          single idea works better than a list of unrelated ideas.
                        </td>
                      </tr>
                      <tr>
                        <td className="px-4 py-3 font-medium text-foreground">Model</td>
                        <td className="px-4 py-3 text-muted-foreground">
                          Filter by job and provider. The picker shows the ZAR
                          estimate; the actual provider cost settles after the run.
                        </td>
                      </tr>
                      <tr>
                        <td className="px-4 py-3 font-medium text-foreground">Inputs</td>
                        <td className="px-4 py-3 text-muted-foreground">
                          Start/end frames, reference images, or a source clip.
                          Uploads go directly to Vercel Blob in production.
                        </td>
                      </tr>
                      <tr>
                        <td className="px-4 py-3 font-medium text-foreground">Batch</td>
                        <td className="px-4 py-3 text-muted-foreground">
                          Up to four results per press. Each unit is a real
                          provider request and is priced separately.
                        </td>
                      </tr>
                      <tr>
                        <td className="px-4 py-3 font-medium text-foreground">Gallery</td>
                        <td className="px-4 py-3 text-muted-foreground">
                          History, favorites, download, reuse and delete. The
                          server run log can restore a finished result.
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="mt-5 rounded-xl border border-primary/20 bg-secondary/40 p-4 text-sm leading-relaxed text-secondary-foreground">
                  <strong className="text-foreground">Recovery:</strong> if a
                  delivery is marked failed but the provider job id survived, the
                  app can re-read OpenRouter and pull the finished file down.
                  Pressing recover never starts a second render.
                </div>
              </Section>

              <Section
                id="motion"
                eyebrow="Motion transfer"
                title="Portrait + performance, on the dedicated page"
                intro="The /motion page is the legacy motion-transfer workflow. It is separate from the studio's Video → video mode."
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <InfoCard icon={Upload} title="Inputs">
                    A front-facing portrait up to 10 MB and a performance clip up
                    to 20 MB. Use one subject, a steady camera and a continuous
                    take of roughly 3–10 seconds.
                  </InfoCard>
                  <InfoCard icon={SlidersHorizontal} title="Settings">
                    Resolution (720p or 1080p), structure vs motion match,
                    aspect ratio, motion strength and an optional negative prompt.
                  </InfoCard>
                  <InfoCard icon={Wand2} title="What it does">
                    Copies the movement, timing and camera work from the
                    performance clip onto the portrait.
                  </InfoCard>
                  <InfoCard icon={Cloud} title="Public HTTPS">
                    Exact video-reference transfer needs a public source URL. On
                    the deployed app the page falls back to sampled keyframes
                    because Vercel functions have no persistent upload store.
                  </InfoCard>
                </div>
                <div className="mt-5 rounded-xl border border-border bg-card p-4 text-sm leading-relaxed text-muted-foreground">
                  For production clip editing, use the studio's{" "}
                  <strong className="text-foreground">Video → video</strong> mode:
                  uploads go to Vercel Blob and OpenRouter receives a public
                  HTTPS URL. The motion page is best treated as a legacy,
                  browser-side workflow.
                </div>
              </Section>

              <Section
                id="sound"
                eyebrow="Sound Studio"
                title="Narration, captions and a timeline — deferred"
                intro="The /sound route and its interface exist, but the hosted audio pipeline is not part of the Vercel deployment."
              >
                <div className="grid gap-4 sm:grid-cols-3">
                  <InfoCard icon={Music2} title="Narration">
                    Planned voice-over and audio generation for silent clips.
                  </InfoCard>
                  <InfoCard icon={Film} title="Captions">
                    Planned speech-aligned captions and timeline controls.
                  </InfoCard>
                  <InfoCard icon={Server} title="Why deferred">
                    The audio backend needs Python and ffmpeg. Keeping it off
                    Vercel avoids pretending a server-only pipeline is running.
                  </InfoCard>
                </div>
              </Section>

              <Section
                id="credits"
                eyebrow="Credits"
                title="Rand credits, holds and settlement"
                intro="Only the configured admin can mint credits. Members spend them; admin runs are free."
              >
                <div className="grid gap-4 md:grid-cols-2">
                  <InfoCard icon={CreditCard} title="Granting access">
                    Open{" "}
                    <Link to="/credits" className="font-medium text-primary hover:underline">
                      /credits
                    </Link>
                    , find the user, and grant a rand amount. Grants are
                    idempotent, so a retried confirmation cannot grant twice.
                  </InfoCard>
                  <InfoCard icon={RefreshCw} title="How a run is charged">
                    The app reserves an estimate, then settles the provider's
                    actual USD cost at <Code>USD_TO_ZAR</Code>. A failure or
                    timeout refunds the hold.
                  </InfoCard>
                </div>
                <div className="mt-5 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-4 font-mono text-xs text-foreground">
                  <span className="rounded-full border border-border px-3 py-1">balance</span>
                  <span className="text-muted-foreground">−</span>
                  <span className="rounded-full border border-border px-3 py-1">reserved</span>
                  <span className="text-muted-foreground">=</span>
                  <span className="rounded-full border border-primary/30 bg-secondary px-3 py-1">available</span>
                  <span className="text-muted-foreground">→</span>
                  <span className="rounded-full border border-primary/30 bg-secondary px-3 py-1">reserve</span>
                  <span className="text-muted-foreground">→</span>
                  <span className="rounded-full border border-primary/30 bg-secondary px-3 py-1">settle or refund</span>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  Source-following edits are charged by the source clip's actual
                  length, so the final charge can differ from the short-duration
                  estimate. Admin runs bypass the ledger entirely.
                </p>
              </Section>

              <Section
                id="lifecycle"
                eyebrow="Generation lifecycle"
                title="What happens after you press Generate"
                intro="The same six stations handle an image, a video, or a clip edit."
              >
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <InfoCard icon={CreditCard} title="1 · Reserve">
                    <Code>reserveCredits()</Code> holds the ZAR estimate. Admin
                    runs skip the hold.
                  </InfoCard>
                  <InfoCard icon={Rocket} title="2 · Submit">
                    <Code>POST /api/generate</Code> validates the plane, creates a
                    job and submits to OpenRouter.
                  </InfoCard>
                  <InfoCard icon={RefreshCw} title="3 · Poll">
                    The browser watches the request ID; the server claims a lease
                    and asks OpenRouter once per active job.
                  </InfoCard>
                  <InfoCard icon={Cloud} title="4 · Archive">
                    A completed output is downloaded into Vercel Blob and the job
                    gets stable content URLs.
                  </InfoCard>
                  <InfoCard icon={CheckCircle2} title="5 · Settle">
                    Actual provider usage becomes the charge; failures and
                    timeouts release the hold.
                  </InfoCard>
                  <InfoCard icon={Film} title="6 · View">
                    The authenticated content route streams the archived file to
                    the gallery, viewer and download action.
                  </InfoCard>
                </div>
              </Section>

              <Section
                id="architecture"
                eyebrow="Under the hood"
                title="One browser, one dispatcher, four stores"
                intro="The deployed app is intentionally small: static SPA, one studio function, a handful of auth/admin functions, Firestore, Blob and OpenRouter."
              >
                <div className="grid gap-3 rounded-xl border border-border bg-card p-4 text-xs font-medium sm:grid-cols-[1fr_auto_1fr_auto_1fr] sm:items-center">
                  <div className="rounded-lg border border-border bg-secondary p-3 text-center">
                    Browser
                    <div className="mt-1 font-normal text-muted-foreground">React + Vite</div>
                  </div>
                  <div className="text-center text-lg text-muted-foreground">→</div>
                  <div className="rounded-lg border border-border bg-secondary p-3 text-center">
                    Vercel Functions
                    <div className="mt-1 font-normal text-muted-foreground">api/studio</div>
                  </div>
                  <div className="text-center text-lg text-muted-foreground">→</div>
                  <div className="rounded-lg border border-border bg-secondary p-3 text-center">
                    Firestore + Blob
                    <div className="mt-1 font-normal text-muted-foreground">jobs, credits, media</div>
                  </div>
                </div>
                <div className="mt-4 grid gap-4 sm:grid-cols-3">
                  <InfoCard icon={Server} title="10 functions">
                    The Hobby plan allows 12. Public studio routes are rewritten
                    into one dispatcher; admin, auth, health and the proxy are separate.
                  </InfoCard>
                  <InfoCard icon={Database} title="Firestore is the state">
                    Jobs, profiles, balances, reservations and settlements. The
                    functions themselves are stateless.
                  </InfoCard>
                  <InfoCard icon={Cloud} title="Blob is the bridge">
                    Public HTTPS for OpenRouter; the app reads it back through an
                    authenticated, range-ready content route.
                  </InfoCard>
                </div>
                <a
                  href="/docs/OpenHiggsfield-Deployed-Structure-Map.pdf"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
                >
                  Open the illustrated structure map
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </Section>

              <Section
                id="media"
                eyebrow="Media & edits"
                title="Uploads, archives and the edit rules"
                intro="Media handling is the part most likely to surprise a first-time user."
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <InfoCard icon={Upload} title="Uploads">
                    The browser uploads straight to Vercel Blob after a
                    short-lived token. Files over 8 MB use multipart, so the 4.5
                    MB function-body limit is not a constraint.
                  </InfoCard>
                  <InfoCard icon={Film} title="Results">
                    Results are archived to Blob and streamed through{" "}
                    <Code>/api/generate/content/...</Code> with ownership checks
                    and range support.
                  </InfoCard>
                  <InfoCard icon={Wand2} title="Seedance edits">
                    A source clip must be 4–30 seconds. Seedance edits omit{" "}
                    <Code>aspect_ratio</Code> and <Code>duration</Code>; the
                    output follows the source.
                  </InfoCard>
                  <InfoCard icon={SlidersHorizontal} title="Flux edits">
                    FLUX Video Edit preserves the source geometry and uses a flat
                    video hold. FLUX Video Upscale is admin-only until its input
                    size is measured.
                  </InfoCard>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  Local video editing needs a public HTTPS tunnel because
                  OpenRouter cannot fetch <Code>localhost</Code>. The deployed
                  app uses Blob and needs no extra setup.
                </p>
              </Section>

              <Section
                id="security"
                eyebrow="Security"
                title="Where the keys and trust boundaries live"
                intro="The browser is a client, not a secret store."
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <InfoCard icon={ShieldCheck} title="Sign-in">
                    Google identity, Firebase verification and an HTTP-only
                    session cookie. Cookie-backed mutations are same-origin checked.
                  </InfoCard>
                  <InfoCard icon={KeyRound} title="Provider key">
                    OpenRouter is called server-side. Members never need a key;
                    only the configured admin may add a browser key.
                  </InfoCard>
                  <InfoCard icon={Cloud} title="Blob">
                    Blob URLs are public because OpenRouter must fetch clips and
                    results. The content route is the private front door.
                  </InfoCard>
                  <InfoCard icon={Database} title="Firestore">
                    Profiles, jobs and the ledger live server-side. The admin
                    dashboard re-checks the configured admin email on every call.
                  </InfoCard>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  Never put a provider key, service-account JSON or Blob token
                  behind a <Code>VITE_</Code> variable. Those values are compiled
                  into the browser bundle. See{" "}
                  <a
                    href="https://github.com/Keletsi/ai-influencer/blob/main/AUTHENTICATION.md"
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-primary hover:underline"
                  >
                    AUTHENTICATION.md
                  </a>{" "}
                  for the full flow.
                </p>
              </Section>

              <Section
                id="faq"
                eyebrow="Troubleshooting"
                title="Questions, answered"
                intro="Short answers to the things that trip people up."
              >
                <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-secondary">
                      <HelpCircle className="h-4 w-4 text-primary" />
                    </span>
                    <div>
                      <h3 className="text-sm font-semibold text-foreground">
                        Common questions
                      </h3>
                      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                        Open a question to read the answer.
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 divide-y divide-border">
                    {FAQ.map((item) => (
                      <details key={item.q} className="group py-3">
                        <summary className="flex cursor-pointer list-none items-start justify-between gap-3 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
                          <span>{item.q}</span>
                          <span className="mt-0.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-45">
                            +
                          </span>
                        </summary>
                        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                          {item.a}
                        </p>
                      </details>
                    ))}
                  </div>
                </div>
              </Section>

              <div className="rounded-2xl border border-primary/20 bg-secondary/40 p-5">
                <h3 className="text-sm font-semibold text-foreground">
                  Still stuck?
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  The source repository has the deployment notes, environment
                  reference and issue tracker. Include the request ID and the
                  provider message when reporting a failed run.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <a
                    href="https://github.com/Keletsi/ai-influencer"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
                  >
                    <Github className="h-3.5 w-3.5" />
                    Repository
                  </a>
                  <a
                    href="https://github.com/Keletsi/ai-influencer/issues"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
                  >
                    <HelpCircle className="h-3.5 w-3.5" />
                    Open an issue
                  </a>
                  <a
                    href="/docs/OpenHiggsfield-Deployed-Structure-Map.pdf"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    Structure map
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      <AppFooter />
    </div>
  );
}
