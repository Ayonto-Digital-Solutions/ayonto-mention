import * as React from "react";

/**
 * The pictures on the buttons. Drawn here, because the icons of Fluent are not
 * part of what the Power Apps platform hands a control, and a library of them
 * would be carried along by every form.
 */
const icon = (children: React.ReactNode): React.ReactElement => (
    <svg
        aria-hidden="true"
        fill="none"
        focusable="false"
        height="20"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.4"
        viewBox="0 0 20 20"
        width="20"
    >
        {children}
    </svg>
);

const LINES = <path d="M8.5 5h8M8.5 10h8M8.5 15h8" />;

const digit = (y: number, text: string): React.ReactElement => (
    <text fill="currentColor" fontFamily="inherit" fontSize="6.5" stroke="none" x="2.5" y={y}>
        {text}
    </text>
);

export const ICONS = {
    strikethrough: icon(
        <>
            <path d="M13.6 6.2C13 4.9 11.7 4.2 10 4.2c-2 0-3.5 1-3.5 2.7 0 1 .5 1.7 1.5 2.2M6.3 13.3c.5 1.6 1.9 2.5 3.8 2.5 2.2 0 3.7-1.1 3.7-2.8 0-.5-.1-.9-.3-1.2" />
            <path d="M3.5 10.4h13" />
        </>,
    ),
    highlight: icon(
        <>
            <path d="M11.8 3.8l4.4 4.4-5.6 5.6H7.2l-1-1V9.4z" />
            <path d="M6.2 12.8L4 15h3.6l1-1.2M3.5 17.3h13" />
        </>,
    ),
    code: icon(<path d="M4 6.5L7 10l-3 3.5M9.5 14.5h6.5" />),
    bullet: icon(
        <>
            {LINES}
            <g fill="currentColor" stroke="none">
                <circle cx="4" cy="5" r="1.2" />
                <circle cx="4" cy="10" r="1.2" />
                <circle cx="4" cy="15" r="1.2" />
            </g>
        </>,
    ),
    ordered: icon(
        <>
            {LINES}
            {digit(7.2, "1")}
            {digit(12.2, "2")}
            {digit(17.2, "3")}
        </>,
    ),
    task: icon(
        <>
            <path d="M10.5 6h6M10.5 14h6" />
            <rect height="5" rx="1" width="5" x="3" y="3.5" />
            <path d="M4.2 6l1 1 1.7-2" strokeWidth="1.1" />
            <rect height="5" rx="1" width="5" x="3" y="11.5" />
        </>,
    ),
    quote: icon(
        <>
            <path d="M4 4v12" strokeWidth="2" />
            <path d="M8 6h8.5M8 10h8.5M8 14h5" />
        </>,
    ),
    link: icon(
        <path d="M8.5 11.5a3 3 0 0 0 4.3 0l2.7-2.7a3 3 0 0 0-4.3-4.3l-1 1M11.5 8.5a3 3 0 0 0-4.3 0l-2.7 2.7a3 3 0 0 0 4.3 4.3l1-1" />,
    ),
    image: icon(
        <>
            <rect height="12" rx="1.5" width="14" x="3" y="4" />
            <circle cx="7" cy="8" r="1.2" />
            <path d="M3.5 14.5l4-3.7 2.6 2.3 2.7-3 3.9 4" />
        </>,
    ),
    rule: icon(
        <>
            <path d="M3 10h14" strokeWidth="1.8" />
            <path d="M6 5.5h8M6 14.5h8" opacity="0.5" />
        </>,
    ),
    more: icon(
        <g fill="currentColor" stroke="none">
            <circle cx="4.5" cy="10" r="1.4" />
            <circle cx="10" cy="10" r="1.4" />
            <circle cx="15.5" cy="10" r="1.4" />
        </g>,
    ),
    open: icon(<path d="M7 8.5l3 3 3-3" />),
    signs: icon(<path d="M6.5 5.5L2.5 10l4 4.5M13.5 5.5l4 4.5-4 4.5M11.5 4l-3 12" />),
    undo: icon(<path d="M7 4.5L3.5 8 7 11.5M3.8 8H12a4 4 0 0 1 0 8H8" />),
    redo: icon(<path d="M13 4.5L16.5 8 13 11.5M16.2 8H8a4 4 0 0 0 0 8h4" />),
} as const;
