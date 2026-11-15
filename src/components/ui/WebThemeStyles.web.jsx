import React, { useEffect } from 'react';
import useAppTheme from '../../hooks/useAppTheme';
import { useScheduleData } from '../../context/ScheduleProvider';
import { cssTransition } from '../../config/motion';

export default function WebThemeStyles() {
  const { colorScheme, colors } = useAppTheme();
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
    @media (hover: hover) and (pointer: fine) {
      [data-planit-hover="row"]:hover {
        background-color: var(--planit-hover) !important;
      }
      [data-planit-schedule-card]:not(:hover):not(:focus-within) [data-planit-schedule-actions="closed"] {
        opacity: 0 !important;
      }
    }
    @media (prefers-reduced-motion: no-preference) {
      [role="button"], [role="tab"], [role="link"], [role="menuitem"], [data-planit-hover] {
        transition: ${cssTransition(['background-color', 'border-color', 'color', 'box-shadow'], 'fast')};
      }
    }
    :is([role="button"], [role="link"], [role="switch"], [role="checkbox"], [role="radio"], [role="tab"], [data-planit-task-card], a):focus-visible {
      outline: 2px solid var(--planit-focus-ring);
      outline-offset: 2px;
    }
    [data-planit-hover="row"]:focus-visible {
      outline-offset: -2px;
    }
    /* A field made of an input and buttons shows one ring around the whole field, not around the bare input. */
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
