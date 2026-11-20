const poster = "/media/classroom-hero.webp";

/** 课堂横幅静态帧。视频版已回退（解码卡顿），保留组件槽位便于日后恢复。 */
export default function HeroArtwork() {
  return <figure>
    <img
      src={poster}
      width={2560}
      height={600}
      alt="老师指向树形图，两名学生分别在键盘上练习、在白板上书写，桌旁有一个小机器人。"
    />
  </figure>;
}
