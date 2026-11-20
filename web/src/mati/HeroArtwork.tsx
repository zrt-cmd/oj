import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const poster = "/media/classroom-hero.webp";
const reducedMotion = "(prefers-reduced-motion: reduce)";

function subscribeToMotion(listener: () => void) {
  const preference = window.matchMedia(reducedMotion);
  preference.addEventListener("change", listener);
  return () => preference.removeEventListener("change", listener);
}

function HeroVideo() {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const player = video.current;
    if (!player) return;
    let active = true;
    const showPoster = () => setFailed(true);
    player.addEventListener("error", showPoster);
    if (!player.hasAttribute("src")) player.src = "/media/classroom-hero.mp4";
    void player.play().catch((error: DOMException) => {
      if (active && (player.error || error.name === "NotSupportedError")) showPoster();
    });
    return () => {
      active = false;
      player.removeEventListener("error", showPoster);
    };
  }, []);
  if (failed) return null;

  return <video
    ref={video}
    poster={poster}
    width={2560}
    height={600}
    autoPlay muted loop playsInline
    aria-hidden="true"
  />;
}

export default function HeroArtwork() {
  const usePoster = useSyncExternalStore(subscribeToMotion, () => window.matchMedia(reducedMotion).matches, () => true);
  return <figure>
    <img
      src={poster}
      width={2560}
      height={600}
      alt="老师指向树形图，两名学生分别在键盘上练习、在白板上书写，桌旁有一个小机器人。"
    />
    {!usePoster && <HeroVideo />}
  </figure>;
}
