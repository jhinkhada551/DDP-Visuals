import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight, AudioWaveform, CircleDot, Download, Image as ImageIcon, Layers,
  MonitorPlay, MousePointer2, Play, SlidersHorizontal, Sparkles, Upload, Zap, TrendingUp,
} from 'lucide-react';
import { TEMPLATES } from '../engine/templates';
import type { Project, Template } from '../types';
import { useStudio } from '../store';
import { TemplatePreview } from './TemplatePreview';
import { Brand, DevWatermark } from './Brand';
import { fetchTemplates, useTemplate as trackUse, type CommunityTemplate } from '../api';
import { UserAuth } from './UserAuth';

type GalleryItem = {
  id: string;
  name: string;
  tagline: string;
  accent: string;
  project: Project;
  creator?: string;
  thumbnail?: string | null;
  community?: boolean;
  uses: number;
};

function openTemplate(item: GalleryItem) {
  useStudio.getState().applyTemplate({
    id: item.id,
    name: item.name,
    tagline: item.tagline,
    accent: item.accent,
    project: item.project,
  } as Template);
  trackUse(item.id).catch(() => {});
  window.location.hash = '#/studio';
}

const marqueeItems = [
  'TRAP NATION SPECTRUM', 'LINE VISUALIZER', 'LOGO VISUALIZERS', 'PARTICLES TO CAMERA',
  '60 FPS PREVIEW', '4K EXPORT', 'SOUND REACTIVE OBJECTS', 'MP4 / WEBM',
];

export function HomePage() {
  const [filter, setFilter] = useState<'all' | 'wide' | 'vertical'>('all');
  const [sort, setSort] = useState<'popular' | 'newest'>('popular');
  const [community, setCommunity] = useState<CommunityTemplate[]>([]);
  const [usage, setUsage] = useState<Record<string, number>>({});
  const [totalVisitors, setTotalVisitors] = useState<number | null>(null);
  const [totalUsers, setTotalUsers] = useState<number | null>(null);
  const [statsOk, setStatsOk] = useState<boolean | null>(null);

  useEffect(() => { document.title = 'DD PROD VISUALS — Music Visualizer Studio'; }, []);

  useEffect(() => {
    fetchTemplates().then((d) => { setCommunity(d.templates || []); setUsage(d.usage || {}); }).catch(() => {});
  }, []);

  useEffect(() => {
    const load = () => fetch('/api/stats').then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); }).then(d => { if (d) { if (typeof d.totalVisitors === 'number') setTotalVisitors(d.totalVisitors); if (typeof d.totalUsers === 'number') setTotalUsers(d.totalUsers); setStatsOk(true); } }).catch(() => setStatsOk(false));
    load();
    const t = window.setInterval(load, 15000);
    return () => window.clearInterval(t);
  }, []);

  const trap = useMemo(() => TEMPLATES.find((t) => t.id === 'trap-nation-classic') || TEMPLATES[0], []);

  const allItems: GalleryItem[] = useMemo(() => {
    const builtIn: GalleryItem[] = TEMPLATES.map((t) => ({
      id: t.id, name: t.name, tagline: t.tagline, accent: t.accent, project: t.project,
      creator: 'DD PROD VISUALS', community: false, uses: usage[t.id] || 0,
    }));
    const comm: GalleryItem[] = community.map((t) => ({
      id: t.id, name: t.name, tagline: t.description || 'Community template', accent: '#7dd3fc',
      project: t.project, creator: t.creator, thumbnail: t.thumbnail, community: true, uses: usage[t.id] || 0,
    }));
    const merged = [...builtIn, ...comm];
    merged.sort((a, b) => sort === 'popular' ? (b.uses - a.uses) : 0);
    return merged;
  }, [community, usage, sort]);

  const templates = useMemo(() => allItems.filter((t) => {
    if (t.id === 'blank') return filter === 'all';
    if (filter === 'vertical') return t.project.designHeight > t.project.designWidth;
    if (filter === 'wide') return t.project.designWidth >= t.project.designHeight;
    return true;
  }), [allItems, filter]);

  const startBlank = () => { useStudio.getState().newBlankProject(); window.location.hash = '#/studio'; };

  return (
    <div className="home">
      <header className="site-header">
        <Brand />
        <nav className="site-nav" aria-label="Main">
          <a href="#templates">Templates</a>
          <a href="#features">Studio</a>
          <a href="#workflow">Workflow</a>
        </nav>
        <div className="site-header__right">
          <UserAuth />
          <a className="btn btn--sm" href="#/studio">Open studio <ArrowRight size={14} /></a>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="hero__grid">
            <div className="hero__copy">
              <div className="eyebrow"><span className="eyebrow__dot" />Browser-native music visualizer studio<span className="eyebrow__tag">V1.0</span></div>
              <h1 className="hero__title">MAKE SOUND<br /><span className="hero__title-outline">LOOK LOUD.</span></h1>
              <p className="hero__lede">DD PROD VISUALS is a realtime visual lab for artists. Drop a logo and a track, assign sound reactions, and export a clean 4K video — all inside your browser.</p>
              <div className="hero__actions">
                <a className="btn btn--lg" href="#/studio"><Play size={16} fill="currentColor" />Open the studio</a>
                <a className="btn btn--ghost btn--lg" href="#templates">Open Templates <ArrowRight size={15} /></a>
              </div>
              <div className="hero__stats">
                <div><strong>60</strong><span>fps realtime preview</span></div>
                <div><strong>4K</strong><span>hardware-fast export</span></div>
                <div><strong>{totalVisitors ?? '-'}</strong><span>total visitors</span></div>
                <div><strong>{totalUsers ?? '-'}</strong><span>total users</span></div>
              </div>
              {statsOk === false && <div style={{ marginTop: 8, fontSize: 12, color: '#ff9b9b' }}>Live stats unavailable — server API not reachable.</div>}
            </div>

            <div className="hero__visual">
              <div className="hero-frame">
                <TemplatePreview project={trap.project} className="hero-frame__canvas" autoplay playOnHover={false} />
                <div className="hero-frame__top">
                  <span className="live-chip"><i />LIVE PREVIEW</span>
                  <span className="mono-chip">16:9 / 1920×1080</span>
                </div>
                <div className="hero-frame__bottom">
                  <div><span className="hero-frame__label">FEATURED TEMPLATE</span><strong>{trap.name}</strong></div>
                  <button className="btn btn--sm" onClick={() => openTemplate({ id: trap.id, name: trap.name, tagline: trap.tagline, accent: trap.accent, project: trap.project, uses: usage[trap.id] || 0 })}>Use it <ArrowRight size={13} /></button>
                </div>
                <span className="corner corner--tl" /><span className="corner corner--tr" /><span className="corner corner--bl" /><span className="corner corner--br" />
              </div>
              <div className="hero__float hero__float--a"><AudioWaveform size={15} /><span>BASS → RING BOOST</span></div>
              <div className="hero__float hero__float--b"><MousePointer2 size={15} /><span>DRAG. SCALE. REACT.</span></div>
            </div>
          </div>
        </section>

        <div className="marquee" aria-hidden="true">
          <div className="marquee__track">
            {[...marqueeItems, ...marqueeItems].map((item, i) => (<span key={`${item}-${i}`}>{item}<i>◆</i></span>))}
          </div>
        </div>

        <section className="section" id="templates">
          <div className="section__head">
            <div>
              <div className="eyebrow"><span className="eyebrow__dot" />Start from a scene</div>
              <h2>Templates that hit.</h2>
            </div>
            <p>Every template is a full project. Swap the logo, drop your track, then edit any layer, color or sound reaction. Nothing is locked.</p>
          </div>

          <div className="filter-row">
            <div className="chips">
              {([['all', 'All scenes'], ['wide', 'Widescreen'], ['vertical', 'Vertical / Reels']] as const).map(([value, label]) => (
                <button key={value} className={`chip ${filter === value ? 'is-active' : ''}`} onClick={() => setFilter(value)}>{label}</button>
              ))}
              <button className={`chip ${sort === 'popular' ? 'is-active' : ''}`} onClick={() => setSort(sort === 'popular' ? 'newest' : 'popular')}><TrendingUp size={13} /> {sort === 'popular' ? 'Popular' : 'Default'}</button>
            </div>
            <button className="btn btn--ghost btn--sm" onClick={startBlank}><Sparkles size={14} /> Start from scratch</button>
          </div>

          <div className="template-grid">
            {templates.map((template, i) => (
              <article className="template-card" key={template.id}>
                <div className="template-card__preview">
                  <TemplatePreview project={template.project} autoplay={false} playOnHover={true} />
                  <div className="template-card__shade" />
                  <div className="template-card__top">
                    <span className="mono-chip">{String(i + 1).padStart(2, '0')}</span>
                    <span className="mono-chip">{template.project.designWidth >= template.project.designHeight ? '16:9' : '9:16'}</span>
                    {template.community ? <span className="mono-chip">COMMUNITY</span> : null}
                  </div>
                  <div className="template-card__bottom">
                    <div>
                      <h3>{template.name}</h3>
                      <p>{template.tagline}</p>
                      <small className="template-card__meta">by {template.creator || 'DD PROD VISUALS'} · {template.uses} uses</small>
                    </div>
                    <button className="btn btn--sm" onClick={() => openTemplate(template)}>Open <ArrowRight size={13} /></button>
                  </div>
                  <span className="template-card__accent" style={{ background: template.accent }} />
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="section spotlight" id="features">
          <div className="spotlight__copy">
            <div className="eyebrow"><span className="eyebrow__dot" />The studio</div>
            <h2>Not a filter pack.<br />A visual instrument.</h2>
            <p>Build scenes from layers that actually understand music. Assign bass, mids, highs, volume or a single frequency band to any property — scale, rotation, glow, hue, position, energy.</p>
            <ul className="check-list">
              <li><ImageIcon size={16} /> Upload logos and photos, or drop them straight on the canvas</li>
              <li><Layers size={16} /> Stack text, shapes, rings, bars and particles in any order</li>
              <li><SlidersHorizontal size={16} /> Nudge with sliders, drag on canvas, scroll to scale</li>
              <li><MonitorPlay size={16} /> Realtime preview while the track plays — no waiting</li>
            </ul>
            <a className="btn" href="#/studio">Build your first scene <ArrowRight size={15} /></a>
          </div>
          <div className="spotlight__panel">
            <div className="mock-window">
              <div className="mock-window__bar"><span /><span /><span /><em>DD PROD VISUALS / STUDIO</em></div>
              <div className="mock-window__body">
                <div className="mock-layers">{[['Artist Name','TEXT'],['Logo Rim','RING'],['Logo','IMAGE'],['Inner Spectrum','SPECTRUM'],['Outer Spectrum','SPECTRUM'],['Rush Particles','PARTICLES']].map(([name, tag], idx) => (<div className={`mock-layer ${idx === 2 ? 'is-active' : ''}`} key={name}><i /><span>{name}</span><em>{tag}</em></div>))}</div>
                <div className="mock-stage"><div className="mock-rings"><span /><span /><span /></div><div className="mock-logo">DD</div><div className="mock-wave">{Array.from({ length: 28 }).map((_, i) => (<i key={i} style={{ height: `${12 + ((i * 37) % 46)}%` }} />))}</div></div>
                <div className="mock-inspector"><span className="mock-inspector__label">SOUND REACTIONS</span><div className="mock-react"><b>BASS</b><i>→</i><b>ENERGY</b><em>+0.70</em></div><div className="mock-react"><b>BEAT</b><i>→</i><b>SCALE</b><em>+0.06</em></div><div className="mock-slider"><span /><i style={{ width: '68%' }} /></div><span className="mock-inspector__label">EXPORT</span><div className="mock-export-row"><b>3840 × 2160</b><em>60 FPS</em></div><div className="mock-export-row"><b>QUALITY PRIORITY</b><em>MAX</em></div></div>
              </div>
            </div>
          </div>
        </section>

        <section className="section features">
          <div className="feature-card"><span className="feature-card__icon"><AudioWaveform size={20} /></span><span className="feature-card__num">01</span><h3>Reactive by design</h3><p>Six audio sources, eight targets. Chain multiple reactions per layer and smooth them so the motion feels like design — not chaos.</p><div className="tag-row"><span className="tag">BASS</span><span className="tag">MIDS</span><span className="tag">HIGHS</span><span className="tag">BEAT</span><span className="tag">BAND</span></div></div>
          <div className="feature-card"><span className="feature-card__icon"><Zap size={20} /></span><span className="feature-card__num">02</span><h3>Fast where it counts</h3><p>GPU-rendered WebGL scenes, a low-latency analyser for instant preview, and hardware-accelerated WebCodecs encoding for export.</p><div className="tag-row"><span className="tag">WEBGL2</span><span className="tag">WEBCODECS</span><span className="tag">REALTIME</span></div></div>
          <div className="feature-card"><span className="feature-card__icon"><Download size={20} /></span><span className="feature-card__num">03</span><h3>Export your way</h3><p>Pick a resolution target and a quality priority. The encoder maps your slider to the best bitrate, then renders every frame as fast as the GPU allows.</p><div className="tag-row"><span className="tag">720P</span><span className="tag">1080P</span><span className="tag">4K</span><span className="tag">CUSTOM</span></div></div>
        </section>

        <section className="section workflow" id="workflow">
          <div className="section__head"><div><div className="eyebrow"><span className="eyebrow__dot" />Three steps</div><h2>From upload to upload.</h2></div><p>No timeline mountain. The studio is built around the thing you actually need: a logo, a track, and motion that matches.</p></div>
          <div className="steps">
            <div className="step"><span className="step__num">01</span><div className="step__icon"><Upload size={22} /></div><h3>Drop logo + track</h3><p>PNG, JPG, WebP or SVG for the mark. MP3, WAV, OGG, M4A or FLAC for the audio. Or hit the demo beat and start immediately.</p></div>
            <div className="step"><span className="step__num">02</span><div className="step__icon"><CircleDot size={22} /></div><h3>Assign reactions</h3><p>Choose a source and a target, set the amount and smoothing. Add as many as the scene needs. Preview updates in realtime as the song plays.</p></div>
            <div className="step"><span className="step__num">03</span><div className="step__icon"><Download size={22} /></div><h3>Export with a priority</h3><p>Target 720p, 1080p, 1440p, 4K or a custom size. Lean toward small files or max quality. MP4 or WebM, 30 or 60 fps.</p></div>
          </div>
        </section>

        <section className="cta">
          <div className="cta__inner">
            <div><span className="eyebrow eyebrow--light"><span className="eyebrow__dot" />Ready in one tab</span><h2>Your next drop<br />deserves motion.</h2></div>
            <div className="cta__actions">
              <a className="btn btn--lg" href="#/studio"><Play size={16} fill="currentColor" /> Start creating</a>
              <a className="btn btn--ghost btn--lg" href="#templates">Open Templates</a>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="footer__top">
          <Brand />
          <p>A browser music visualizer studio by DJ ROTBART. Built for artists who move faster than their plugins.</p>
          <div className="footer__links"><a href="#templates">Templates</a><a href="#features">Studio</a><a href="#workflow">Workflow</a><a href="#/studio">Open studio</a><a href="#/dashboard">My Dashboard</a><a href="#/admin">Admin</a></div>
        </div>
        <div className="footer__bottom">
          <span>© 2026 DD PROD VISUALS</span>
          <DevWatermark secret />
          <span className="footer__status"><i /> RENDERED IN YOUR BROWSER</span>
        </div>
      </footer>
    </div>
  );
}
