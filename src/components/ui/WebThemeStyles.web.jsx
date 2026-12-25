import React, { useEffect } from 'react';
import './WebTimePicker.css';
import useWebAppIcon from '../../hooks/useWebAppIcon';
import useAppTheme from '../../hooks/useAppTheme';
import { useScheduleData } from '../../context/ScheduleProvider';
import { cssEasing, cssTransition, WEEK_RESHAPE_MS } from '../../config/motion';

export default function WebThemeStyles() {
  const { colorScheme, colors } = useAppTheme();
  const iconUri = useWebAppIcon(colorScheme);
  const { lang } = useScheduleData();

  // Screen readers pick their voice and the browser its hyphenation from the page language.
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  return <>
    <meta name="theme-color" content={colors.backgroundColor} />
    <style>{`
    :root {
      color-scheme: ${colorScheme};
      --planit-scrollbar-thumb: ${colors.textColor3};
      --planit-scrollbar-thumb-hover: ${colors.textColor2};
      --planit-hover: ${colors.hoverColor};
      --planit-focus-ring: ${colors.textColor};
    }
    [data-planit-app-icon] {
      background-image: url("${iconUri}");
      background-size: cover;
    }
    @media (hover: hover) and (pointer: fine) {
      [data-planit-hover="row"]:hover {
        background-color: var(--planit-hover) !important;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      :root { --planit-button-transition: none; }
    }
    @media (prefers-reduced-motion: no-preference) {
      [role="button"], [role="tab"], [role="link"], [role="menuitem"], [data-planit-hover] {
        transition: ${cssTransition(['background-color', 'border-color', 'color', 'box-shadow'], 'fast')};
      }
      /* As the week opens up for a drag or for editing, room is made first and the new days and rows show in it
         after: the rows already there ease to their new height, added day columns widen from nothing and added
         rows grow in, each fading in once it has room. Closing plays it backwards: the extras fade first, then give
         their room back. Each also takes back the gap beside it (--planit-grid-gap), so nothing jumps at the end.
         The week grid takes no drop while it opens up. */
      [data-planit-grid-rows="resizing"], [data-planit-grid-rows="resizing"] > *,
      [data-planit-grid-rows="resizing"] :is([data-planit-grid-card], [data-planit-grid-mark]) {
        transition: ${cssTransition(['top', 'height', 'margin-top', 'padding-bottom'], WEEK_RESHAPE_MS, 'inOut')};
      }
      [data-planit-appear="column"] {
        animation: planit-column-in ${WEEK_RESHAPE_MS}ms ${cssEasing('inOut')} both;
      }
      [data-planit-appear="row"] {
        animation: planit-row-in ${WEEK_RESHAPE_MS}ms ${cssEasing('inOut')} both;
      }
      [data-planit-appear="column-out"] {
        animation: planit-column-out ${WEEK_RESHAPE_MS}ms ${cssEasing('inOut')} both;
      }
      [data-planit-appear="row-out"] {
        animation: planit-row-out ${WEEK_RESHAPE_MS}ms ${cssEasing('inOut')} both;
      }
    }
    /* The grips that stretch a class of the week show only on the card under the pointer. */
    [data-planit-grid-grip] { opacity: 0; }
    [data-planit-grid-card]:hover [data-planit-grid-grip] { opacity: 0.9; }
    @keyframes planit-column-in {
      from { flex-grow: 0; opacity: 0; margin-left: calc(-1 * var(--planit-grid-gap, 0px)); }
      45% { opacity: 0; }
    }
    @keyframes planit-row-in {
      from { height: 0; opacity: 0; margin-top: calc(-1 * var(--planit-grid-gap, 0px)); }
      45% { opacity: 0; }
    }
    @keyframes planit-column-out {
      40% { opacity: 0; }
      to { flex-grow: 0; opacity: 0; margin-left: calc(-1 * var(--planit-grid-gap, 0px)); }
    }
    @keyframes planit-row-out {
      40% { opacity: 0; }
      to { height: 0; opacity: 0; margin-top: calc(-1 * var(--planit-grid-gap, 0px)); }
    }
    :is([role="button"], [role="link"], [role="switch"], [role="checkbox"], [role="radio"], [role="tab"], [data-planit-task-card], a):focus-visible {
      outline: 2px solid var(--planit-focus-ring);
      outline-offset: 2px;
    }
    [data-planit-hover="row"]:focus-visible {
      outline-offset: -2px;
    }
    /* A field made of an input and buttons shows one ring around the whole field, not around the bare input. */
    [data-planit-field] :is(input, textarea):focus-visible {
      outline: none;
    }
    [data-planit-field]:has(:is(input, textarea):focus-visible) {
      outline: 2px solid var(--planit-focus-ring);
      outline-offset: 2px;
    }
    @supports not selector(:has(*)) {
      [data-planit-field]:focus-within {
        outline: 2px solid var(--planit-focus-ring);
        outline-offset: 2px;
      }
    }
    html, body {
      background-color: ${colors.backgroundColor};
    }
    * {
      --planit-scrollbar-top: 0px;
      --planit-scrollbar-bottom: 0px;
    }
    @media (forced-colors: none) {
      *::-webkit-scrollbar {
        width: 10px;
        height: 10px;
      }
      *::-webkit-scrollbar-track, *::-webkit-scrollbar-corner {
        background: transparent;
      }
      *::-webkit-scrollbar-track:vertical {
        margin-top: var(--planit-scrollbar-top);
        margin-bottom: var(--planit-scrollbar-bottom);
      }
      *::-webkit-scrollbar-thumb {
        background-color: var(--planit-scrollbar-thumb);
        background-clip: padding-box;
        border: 2px solid transparent;
        border-radius: 10px;
        min-height: 40px;
      }
      *::-webkit-scrollbar-thumb:hover {
        background-color: var(--planit-scrollbar-thumb-hover);
      }
      *::-webkit-scrollbar-button {
        display: none;
      }
      @supports not selector(::-webkit-scrollbar) {
        * {
          scrollbar-width: thin;
          scrollbar-color: var(--planit-scrollbar-thumb) transparent;
        }
      }
    }
    `}</style>
  </>;
}
