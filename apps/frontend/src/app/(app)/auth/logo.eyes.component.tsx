'use client';

import { FC, useEffect, useRef } from 'react';

// The product logo on the sign-in page, with eyes that live: the pupils follow the cursor, and while nobody moves the
// mouse they look at the user, then over the sign-in form, and back. They blink, wake up wide, grow when the cursor
// comes near, and the logo tilts into a smile when the cursor rests on it. All positions are in the picture's own
// 1024 x 1024 units: the drawn eyes sit over the eyes of the logo file.
// Visitors who ask for reduced motion get still eyes.

const MAX_LOOK = 20; // how far a pupil moves inside the eye, in picture units

// One eye of the logo: the white, the moving iris and pupil with two shines, and the lid that blinks.
const Eye: FC<{ cx: number; cy: number; clip: string }> = ({ cx, cy, clip }) => (
  <g className="nany-eye" data-cx={cx} data-cy={cy} clipPath={`url(#${clip})`}>
    <circle cx={cx} cy={cy} r={70} fill="#90defc" />
    <g className="nany-look">
      <circle className="nany-iris" cx={cx} cy={cy} r={54} fill="#0033e7" />
      <circle className="nany-pupil" cx={cx} cy={cy} r={28} fill="#000600" />
      <circle cx={cx + 17} cy={cy - 19} r={12} fill="#fff" />
      <circle cx={cx - 15} cy={cy + 17} r={5} fill="#fff" fillOpacity={0.85} />
    </g>
    <circle className="nany-lid" cx={cx} cy={cy} r={80} fill="#38b6ff" />
  </g>
);

export const LogoEyes: FC<{ src: string; alt: string }> = ({ src, alt }) => {
  const logoRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const logo = logoRef.current;
    const svg = logo?.querySelector('svg');
    if (!logo || !svg) {
      return;
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const eyes = Array.from(svg.querySelectorAll<SVGGElement>('.nany-eye')).map(
      (g) => ({
        cx: Number(g.dataset.cx),
        cy: Number(g.dataset.cy),
        look: g.querySelector<SVGGElement>('.nany-look')!,
        iris: g.querySelector<SVGCircleElement>('.nany-iris')!,
        pupil: g.querySelector<SVGCircleElement>('.nany-pupil')!,
        x: 0,
        y: 0,
        tx: 0,
        ty: 0,
      })
    );

    const born = Date.now();
    let last = Date.now(); // the last time the mouse moved
    let interest = 0;
    let wantInterest = 0;
    let happy = 0;
    let onUser = true;
    let spots = 0;
    let rounds = 0;
    let stopped = false;
    const timers = new Set<number>();

    // A timeout that is cleared when the page is left.
    const later = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
      return id;
    };
    const forget = (id: number | null) => {
      if (id !== null) {
        window.clearTimeout(id);
        timers.delete(id);
      }
    };
    const shown = () => svg.getBoundingClientRect().width > 0;

    // Points the pupils at a place on the screen; a near place makes a smaller move.
    const aim = (px: number, py: number) => {
      const r = svg.getBoundingClientRect();
      const scale = r.width / 1024;
      for (const e of eyes) {
        const dx = px - (r.left + e.cx * scale);
        const dy = py - (r.top + e.cy * scale);
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const pull = Math.min(d / 160, 1) * MAX_LOOK;
        e.tx = (dx / d) * pull;
        e.ty = (dy / d) * pull;
      }
    };
    const straight = () => {
      for (const e of eyes) {
        e.tx = 0;
        e.ty = 0;
      }
    };

    let happyTimer: number | null = null;
    const smile = () => {
      logo.classList.add('happy');
      forget(happyTimer);
      happyTimer = later(() => logo.classList.remove('happy'), 1600);
    };
    const blink = (times: number) => {
      logo.classList.remove('blink');
      void logo.offsetWidth;
      logo.classList.add('blink');
      if (times > 1) {
        later(() => blink(times - 1), 300);
      }
    };

    // The pupils follow the cursor; resting near the logo holds the look and then smiles.
    let restTimer: number | null = null;
    const onMove = (ev: MouseEvent) => {
      last = Date.now();
      aim(ev.clientX, ev.clientY);
      const r = svg.getBoundingClientRect();
      const dx = ev.clientX - (r.left + r.width / 2);
      const dy = ev.clientY - (r.top + r.height / 2);
      wantInterest = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) / 380);
      forget(restTimer);
      if (wantInterest > 0.55) {
        restTimer = later(() => {
          straight();
          smile();
        }, 1300);
      }
    };
    const onLeave = () => {
      wantInterest = 0.35;
      straight();
    };
    document.addEventListener('mousemove', onMove);
    document.documentElement.addEventListener('mouseleave', onLeave);

    // While nobody moves the mouse: look at the user (a blink, a smile every third time), then at 2 or 3 places on
    // the sign-in form, and again.
    const loop = () => {
      let wait = 500;
      if (shown() && Date.now() - last >= 2500) {
        if (onUser) {
          straight();
          wantInterest = 0.4;
          rounds++;
          later(() => blink(1), 250);
          if (rounds % 3 === 0) {
            later(smile, 500);
          }
          onUser = false;
          spots = 2 + Math.floor(Math.random() * 2);
          wait = 1500;
        } else {
          wantInterest = 0.3;
          const form = document.querySelector('[data-auth-form]');
          const box = form ? form.getBoundingClientRect() : null;
          if (box) {
            aim(box.left + Math.random() * box.width, box.top + Math.random() * box.height);
          }
          wait = 900 + Math.random() * 500;
          if (--spots <= 0) {
            onUser = true;
          }
        }
      } else {
        onUser = true;
      }
      later(loop, wait);
    };
    loop();
    straight();

    // Blinks now and then, sometimes twice.
    const schedule = () =>
      later(() => {
        blink(Math.random() < 0.2 ? 2 : 1);
        schedule();
      }, 2500 + Math.random() * 3500);
    schedule();

    const onClick = () => {
      blink(2);
      later(smile, 350);
    };
    logo.addEventListener('click', onClick);

    // One frame loop moves the pupils with a little easing; the eyes are wide when the page opens and settle down.
    let frameId = 0;
    const frame = () => {
      if (stopped) {
        return;
      }
      if (shown()) {
        const age = Math.min((Date.now() - born) / 1100, 1);
        const wow = 1 + 0.3 * Math.pow(1 - age, 2);
        interest += (wantInterest - interest) * 0.08;
        happy += ((logo.classList.contains('happy') ? 1 : 0) - happy) * 0.15;
        const grow = wow * (1 + 0.16 * interest + 0.14 * happy);
        for (const e of eyes) {
          e.x += (e.tx - e.x) * 0.16;
          e.y += (e.ty - e.y) * 0.16;
          e.look.setAttribute('transform', `translate(${e.x.toFixed(2)} ${e.y.toFixed(2)})`);
          e.iris.setAttribute('r', (54 * Math.min(grow, 1.3)).toFixed(2));
          e.pupil.setAttribute('r', (28 * grow).toFixed(2));
        }
      }
      frameId = requestAnimationFrame(frame);
    };
    frameId = requestAnimationFrame(frame);

    return () => {
      stopped = true;
      cancelAnimationFrame(frameId);
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
      document.removeEventListener('mousemove', onMove);
      document.documentElement.removeEventListener('mouseleave', onLeave);
      logo.removeEventListener('click', onClick);
    };
  }, []);

  return (
    <div ref={logoRef} className="nany-logo" title="Say hi">
      <img src={src} alt={alt} className="rounded-[24px]" />
      <svg viewBox="0 0 1024 1024" aria-hidden="true">
        <defs>
          <clipPath id="nany-clip-l">
            <circle cx={311} cy={157} r={77} />
          </clipPath>
          <clipPath id="nany-clip-r">
            <circle cx={755} cy={157} r={77} />
          </clipPath>
        </defs>
        <Eye cx={311} cy={157} clip="nany-clip-l" />
        <Eye cx={755} cy={157} clip="nany-clip-r" />
      </svg>
    </div>
  );
};
