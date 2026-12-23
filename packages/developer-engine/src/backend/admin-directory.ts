import { srijikaMarkUri } from '../brand.js';

export const adminDirectory = {
  'components/Workspace.tsx': String.raw`'use client';
import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import Symbol, { Mark, title } from './Symbol';
import { logout } from '../lib/actions';

export default function Workspace({
  names,
  resource,
  graph = false,
  management = false,
  team = false,
  connections,
  children,
  extra,
}: {
  names: string[]; resource?: string | undefined; graph?: boolean; management?: boolean;
  team?: boolean; connections: boolean; children: React.ReactNode; extra?: React.ReactNode;
}) {
  const [dark, setDark] = useState(false),
    [fold, setFold] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const rail = useRef<HTMLElement>(null);
  useEffect(() => {
    rail.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [resource, graph, fold]);
  useEffect(() => {
    try {
      setDark(localStorage.getItem('admin-theme') === 'dark');
    } catch {}
  }, []);
  function toggleTheme() {
    setDark(!dark);
    try {
      localStorage.setItem('admin-theme', dark ? 'light' : 'dark');
    } catch {}
  }
  function sidebar() {
    return (
      <div className="rail">
        <div className="brand">
          <Mark />
          Srijika Studio
          <button
            className="close"
            aria-label="Close menu"
            onClick={() => drawer.current?.close()}
          >
            <Symbol name="close" />
          </button>
        </div>
        <nav
          aria-label="Main navigation"
          onClick={(event) => {
            if (event.target instanceof Element && event.target.closest('a')) drawer.current?.close();
          }}
        >
          <Link
            href="/"
            aria-current={!resource && !graph && !team ? 'page' : undefined}
          >
            <Symbol name="home" />
            Overview
          </Link>
          {connections && (
            <Link href="/graph-view" aria-current={graph ? 'page' : undefined}>
              <Symbol name="graph" />
              Connections
            </Link>
          )}
          {management && <Link href="/team-access" prefetch={false} aria-current={team?'page':undefined}>
            <Symbol resource="users" />Team access
          </Link>}
          {extra}
          <div className="rail-label">
            Resources <span>{names.length}</span>
          </div>
          {names.map((name) => (
            <Link
              key={name}
              href={'/' + name}
              prefetch={false}
              aria-current={name === resource ? 'page' : undefined}
            >
              <Symbol resource={name} />
              {title(name)}
            </Link>
          ))}
        </nav>
        <form action={logout}>
          <button>
            <Symbol name="exit" />
            Sign out
          </button>
        </form>
      </div>
    );
  }
  return (
    <div
      className={'workspace' + (dark ? ' dark' : '') + (fold ? ' folded' : '')}
    >
      <aside ref={rail}>{sidebar()}</aside>
      <dialog
        ref={drawer}
        aria-label="Workspace menu"
        onClick={(e) => {
          if (e.target === drawer.current) drawer.current?.close();
        }}
      >
        {sidebar()}
      </dialog>
      <div className="canvas">
        <header className="topbar">
          <button
            className="mobile"
            aria-label="Open menu"
            onClick={() => drawer.current?.showModal()}
          >
            <Symbol name="menu" />
          </button>
          <button
            className="desktop"
            aria-label="Toggle sidebar"
            aria-expanded={!fold}
            onClick={() => setFold(!fold)}
          >
            <Symbol name="panel" />
          </button>
          <Link href="/"><span className="wide-label">Administration</span><span className="narrow-label">Srijika Studio</span></Link>
          <Symbol name="next" size={14} />
          <strong>
            {team ? 'Team access' : graph ? 'Connections' : resource ? title(resource) : 'Overview'}
          </strong>
          <button
            className="theme"
            aria-label={dark ? 'Light mode' : 'Dark mode'}
            onClick={toggleTheme}
          >
            <Symbol name={dark ? 'sun' : 'moon'} />
          </button>
        </header>
        <main>{children}</main>
      </div>
    </div>
  );
}
`,
  'components/Directory.tsx': String.raw`'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Symbol, { title } from './Symbol';

function Stack() {
  return (
    <svg className="stack" viewBox="0 0 500 180" aria-hidden="true">
      <defs>
        <pattern id="grid" width="48" height="24" patternUnits="userSpaceOnUse">
          <path
            d="M0 12 24 0 48 12 24 24Z"
            stroke="#76efdb"
            opacity=".18"
            fill="none"
          />
        </pattern>
        <linearGradient id="plate" x2="1" y2="1">
          <stop stopColor="#71f7d7" />
          <stop offset="1" stopColor="#138c91" />
        </linearGradient>
        <linearGradient id="edge">
          <stop stopColor="#0b747a" />
          <stop offset=".5" stopColor="#23d6b3" />
          <stop offset=".51" stopColor="#0b998e" />
          <stop offset="1" stopColor="#0b555f" />
        </linearGradient>
        <path
          id="slab"
          d="M-84 -3L-5 -42Q0 -44 5 -42L84 -3Q90 0 84 3L5 42Q0 44 -5 42L-84 3Q-90 0 -84 -3Z"
        />
      </defs>
      <rect width="500" height="180" fill="url(#grid)" />
      <g fill="none" stroke="#5aebcf" opacity=".65">
        <path d="M24 132l96-48 48 24 96-48M480 12l-72 36-24-12-72 36M480 156l-72-36-48 24-72-36M120 12l96 48" />
        {[
          [24, 132],
          [120, 84],
          [168, 108],
          [480, 12],
          [408, 48],
          [384, 36],
          [408, 120],
          [360, 144],
          [120, 12],
        ].map(([x, y]) => (
          <circle key={x + '-' + y} cx={x} cy={y} r="3" fill="#93ffe2" />
        ))}
      </g>
      {[110, 86, 62].map((y, i) => (
        <g key={y} transform={'translate(275 ' + y + ')'} stroke="#72eedb">
          <use href="#slab" transform="translate(0 8)" fill="#063e50" />
          <path d="M-87 0v8l82 41q5 3 10 0L87 8V0" fill="url(#edge)" />
          <use href="#slab" fill={i === 2 ? 'url(#plate)' : '#0d626e'} />
          <use href="#slab" transform="scale(.83)" fill="none" opacity=".55" />
        </g>
      ))}
      <path
        d="M248 61l27-13 27 13-27 13zM248 69l27 13 27-13"
        fill="none"
        stroke="#e2fff9"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}
export default function Directory({ items }: { items: { name: string; access: string; count: number; color: number }[] }) {
  const [query, setQuery] = useState(''),
    [filter, setFilter] = useState(''),
    [list, setList] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.key === '/' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        e.target instanceof Element && !e.target.closest('input,select,textarea,[contenteditable],dialog') &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault();
        input.current?.focus();
      }
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);
  const visible = items.filter(
    (item) =>
      (!filter || item.access === filter) &&
      (item.name + ' ' + title(item.name))
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const writable = items.filter((item) => item.access === 'Editable').length;
  return (
    <>
      <section className="hero">
        <Stack />
        <div className="intro">
          <h1>Resources</h1>
          <p>Browse and manage your workspace data.</p>
          <div className="stats">
            <span>
              <Symbol name="layers" size={16} />
              {items.length} total
            </span>
            <span>
              <Symbol name="edit" size={15} />
              {writable} editable
            </span>
            <span>
              <Symbol name="eye" size={16} />
              {items.length - writable} read only
            </span>
          </div>
        </div>
      </section>
      <div className="tools">
        <label className="search">
          <Symbol name="search" />
          <input
            ref={input}
            type="search"
            placeholder="Search resources…"
            aria-label="Search resources"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd>/</kbd>
        </label>
        <select
          aria-label="Filter by access"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">All access</option>
          <option>Editable</option>
          <option>Read only</option>
        </select>
        <div className="switch">
          {['Grid', 'List'].map((text, index) => (
            <button
              key={text}
              aria-label={text + ' view'}
              aria-pressed={list === !!index}
              onClick={() => setList(!!index)}
            >
              <Symbol name={index ? 'list' : 'home'} />
            </button>
          ))}
        </div>
      </div>
      <span className="sr" role="status">
        {visible.length} resources
      </span>
      <div className={list ? 'directory rows' : 'directory'}>
        {visible.map(({ name, access, count, color }) => (
          <Link key={name} className="tile" href={'/' + name} prefetch={false}>
            <span className={'stamp tint' + color}>
              <Symbol resource={name} size={21} />
            </span>
            <strong>{title(name)}</strong>
            <small>
              {count} {count === 1 ? 'field' : 'fields'}
            </small>
            <span className={'badge' + (access === 'Editable' ? ' edit' : '')}>
              <Symbol name={access === 'Editable' ? 'edit' : 'eye'} size={13} />
              {access}
            </span>
            <Symbol name="arrow" size={17} />
          </Link>
        ))}
      </div>
      {!visible.length && (
        <section className="empty">
          <Symbol name="search" size={28} />
          <h2>
            {items.length ? 'No matching resources' : 'No resources available'}
          </h2>
          {!!items.length && (
            <button
              onClick={() => {
                setFilter('');
                setQuery('');
                input.current?.focus();
              }}
            >
              Clear search and filters
            </button>
          )}
        </section>
      )}
    </>
  );
}
`,
  'components/Symbol.tsx': String.raw`const paths = {
  home: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  list: 'M4 6h.1M4 12h.1M4 18h.1M9 6h11M9 12h11M9 18h11',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  arrow: 'M6 18 18 6M7 6h11v11',
  next: 'M9 6l6 6-6 6',
  close: 'M6 6l12 12M18 6 6 18',
  exit: 'M10 3H4v18h6M9 12h12M16 7l5 5-5 5',
  graph: 'M4 4h6v6H4zM14 14h6v6h-6zM10 7h7v7M7 10v7h7',
  layers: 'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5M2 17l10 5 10-5',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  tags: 'M3 3h9l9 9-9 9-9-9zM9 7.5A1.5 1.5 0 1 1 6 7.5a1.5 1.5 0 1 1 3 0',
  building: 'M3 21h18M5 21V3h10v18M15 9h4v12M9 7h2M9 11h2M9 15h2',
  pin: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  image:
    'M3 5q0-2 2-2h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2zM3 17l5-5 4 4 4-5 5 5M11 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
  table: 'M3 4h18v16H3zM3 9h18M3 15h18M10 9v11',
  shape: 'M12 2l5 8H7zM3 14h7v7H3zM21 17.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  door: 'M11 4h8v16h-8M3 12h11M9 7l5 5-5 5',
  panel: 'M3 4h18v16H3zM9 4v16',
  menu: 'M3 6h18M3 12h18M3 18h18',
  edit: 'M4 20l1-5L17 3l4 4-12 12zM14 6l4 4',
  eye: 'M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  moon: 'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1',
  filter: 'M3 7h5M12 7h9M3 17h10M17 17h4M8 4h4v6H8zM13 14h4v6h-4z',
  plus: 'M12 5v14M5 12h14',
  check: 'M4 12l5 5L20 6',
  users:
    'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M3 20v-2a7 5 0 0 1 14 0v2M17 5q5 3 0 6M19 14q3 1 3 5',
  orders: 'M5 4h14v18l-4-2-3 2-3-2-4 2zM9 9h6M9 13h5',
};
const kinds: Record<string, keyof typeof paths> = {
  assets: 'image',
  images: 'image',
  brands: 'tags',
  offers: 'tags',
  buildings: 'building',
  venues: 'building',
  categories: 'home',
  edges: 'graph',
  entrances: 'door',
  floors: 'layers',
  points: 'pin',
  places: 'pin',
  shapes: 'shape',
  orders: 'orders',
  users: 'users',
  products: 'box',
};
export function title(value: string) {
  return value
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .replace(/\bId\b/g, 'ID');
}
export function Mark() {
  return <img className="mark" src="${srijikaMarkUri}" width={35} height={35} alt="" />;
}
export default function Symbol({ name, resource, size = 18 }: { name?: keyof typeof paths; resource?: string; size?: number }) {
  const key = resource
    ? Object.hasOwn(kinds, resource)
      ? kinds[resource]
      : 'table'
    : name;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[key ?? 'table']} />
    </svg>
  );
}
`,
};
