// Activity tracker (api.activity-tracker): the small parts the Users tab and the log of one person share (TSD-10): the
// ID copy button, the "anonymous device" tag, "Load more" that also loads on scroll, and the JSON viewer of a line's data.
'use client';

import React, { FC, MouseEvent, useEffect, useRef, useState } from 'react';
import copy from 'copy-to-clipboard';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Button } from '@gitroom/react/form/button';
import { useToaster } from '@gitroom/react/toaster/toaster';

// The objects and arrays of the JSON viewer that start open: the first two levels.
const OPEN_DEPTH = 2;

// A small button that copies a person's ID and confirms it. Inside a row link it copies without opening the link.
export const CopyIdButton: FC<{ id: string; testId: string }> = ({ id, testId }) => {
  const t = useT();
  const toaster = useToaster();

  // Copies the ID to the clipboard and confirms it; the click goes no further (the row link stays where it is).
  const onCopy = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    copy(id);
    toaster.show(t('users_id_copied', 'ID copied to clipboard'), 'success');
  };

  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onCopy}
      className="text-[11px] px-[6px] py-[1px] rounded-[4px] border border-newTableBorder opacity-80 hover:opacity-100 hover:bg-boxHover shrink-0"
    >
      {t('activity_copy', 'Copy')}
    </button>
  );
};

// The small tag of a person who never signed in: an anonymous phone, keyed by its device id.
export const DeviceTag: FC<{ testId: string }> = ({ testId }) => {
  const t = useT();
  return (
    <span
      data-testid={testId}
      className="text-[11px] px-[6px] py-[1px] rounded-[4px] bg-boxFocused text-textItemFocused whitespace-nowrap"
    >
      {t('users_anonymous_device', 'anonymous device')}
    </span>
  );
};

// "Load more" under a list: a button, and a mark under it that loads the next page once it scrolls into view (where
// the browser can tell).
export const LoadMore: FC<{
  loading: boolean;
  onLoad: () => void;
  testId: string;
}> = ({ loading, onLoad, testId }) => {
  const t = useT();
  const mark = useRef<HTMLDivElement>(null);
  const load = useRef(onLoad);
  load.current = onLoad;

  // Loads the next page whenever the mark under the list comes into view.
  useEffect(() => {
    if (!mark.current || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        load.current();
      }
    });
    observer.observe(mark.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="flex flex-col items-center">
      <Button
        secondary
        loading={loading}
        onClick={onLoad}
        data-testid={testId}
      >
        {t('activity_load_more', 'Load more')}
      </Button>
      <div ref={mark} className="h-px w-full" />
    </div>
  );
};

// What the viewer shows for a value that is not an object or an array, coloured by its type.
const Leaf: FC<{ value: unknown }> = ({ value }) => {
  if (typeof value === 'string') {
    return <span className="text-green-400 break-all whitespace-pre-wrap">&quot;{value}&quot;</span>;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return <span className="text-sky-400">{String(value)}</span>;
  }
  return <span className="opacity-60">{value === undefined ? 'undefined' : 'null'}</span>;
};

// One value of the viewer with its key: an object or an array opens and closes; anything else is shown as it is.
const JsonNode: FC<{ name?: string; value: unknown; depth: number }> = ({
  name,
  value,
  depth,
}) => {
  const [open, setOpen] = useState(depth < OPEN_DEPTH);
  const label = name !== undefined ? <span className="opacity-80">{name}: </span> : null;
  if (!value || typeof value !== 'object') {
    return (
      <div className="ps-[14px]">
        {label}
        <Leaf value={value} />
      </div>
    );
  }
  const isArray = Array.isArray(value);
  const entries = isArray
    ? (value as unknown[]).map((item, i) => [String(i), item] as const)
    : Object.entries(value as Record<string, unknown>);
  const summary = isArray ? `[${entries.length}]` : `{${entries.length}}`;
  return (
    <div>
      <button
        type="button"
        data-testid="json-toggle"
        aria-expanded={open}
        onClick={() => setOpen((held) => !held)}
        className="text-start hover:bg-boxHover rounded-[4px]"
      >
        <span className="inline-block w-[14px] opacity-60">{open ? '▾' : '▸'}</span>
        {label}
        <span className="opacity-60">{summary}</span>
      </button>
      {open ? (
        <div className="ps-[14px] border-s border-newTableBorder ms-[5px]">
          {entries.map(([key, item]) => (
            <JsonNode key={key} name={key} value={item} depth={depth + 1} />
          ))}
        </div>
      ) : null}
    </div>
  );
};

// A line's stored data as a tree: each object and array folds, and "Copy all" copies the whole value as JSON.
export const JsonView: FC<{ value: unknown }> = ({ value }) => {
  const t = useT();
  const toaster = useToaster();

  // Copies the whole value, indented, and confirms it.
  const copyAll = () => {
    copy(JSON.stringify(value, null, 2) ?? String(value));
    toaster.show(t('users_data_copied', 'Data copied to clipboard'), 'success');
  };

  return (
    <div className="flex flex-col gap-[6px] min-w-0">
      <div className="flex justify-end">
        <button
          type="button"
          data-testid="person-json-copy"
          onClick={copyAll}
          className="text-[12px] px-[8px] py-[2px] rounded-[4px] border border-newTableBorder hover:bg-boxHover"
        >
          {t('users_copy_all', 'Copy all')}
        </button>
      </div>
      <div className="font-mono text-[12px] leading-[18px] overflow-auto max-h-[60vh] bg-newBgColor rounded-[6px] p-[8px]">
        <JsonNode value={value} depth={0} />
      </div>
    </div>
  );
};
