/* std/keys.h — TSClang std/keys: desktop keyboard events (PLAN-IO.md phase 7,
 * issue #330). keyboard.setRawMode(true) + keyboard.events() give an
 * EventReader<KeyEvent> over the canonical SPSC channel from runtime.h.
 *
 * KeyEvent/KeyCode/EventReader_KeyEvent/TscChannel_KeyEvent are canonical in
 * runtime.h and exist on every target — an AVR matrix driver fills the same
 * channel from an ISR. This header is the desktop transport only: raw mode
 * (termios/Win32 console) + ANSI escape decoding of the stdin byte stream.
 *
 * Semantics note: the ANSI stream carries no key-release information, so
 * every decoded event has down = true. Events are batched: keyboard.events()
 * drains stdin to EOF once (the test runner feeds stdin.txt through a pipe,
 * where raw mode is a no-op) and decodes into the channel; poll() then serves
 * them non-blockingly. Realtime interactive polling arrives with the honest
 * async of PLAN-IO phase 8.
 */
#pragma once

/* Empty on embedded/wasm: only the canonical types from runtime.h are
 * universal, the console transport below needs POSIX/Win32. Including this
 * header there stays harmless. */
#if !defined(TSC_EMBEDDED) && !defined(TSC_WASM)

#ifdef _WIN32
#  include <windows.h>
#  include <io.h>
#else
#  include <unistd.h>
#  include <termios.h>
#endif
#include <stdlib.h>
#include <string.h>

#define TSC_KEYS_EVENT_CAP 128

static KeyEvent _tsc_keys_ring_data[TSC_KEYS_EVENT_CAP];
static TscChannel_KeyEvent _tsc_keys_ch;
static bool _tsc_keys_inited = false;

/* decoder state: 0 ground, 1 after ESC, 2 inside CSI params, 3 after SS3 */
static uint8_t _tsc_keys_state = 0;
static char _tsc_keys_params[8];
static uint8_t _tsc_keys_plen = 0;

/* HID Usage IDs for printable ASCII (US layout): 0x20..0x7E. */
static const uint8_t _tsc_keys_ascii_hid[95] = {
    /*  ' '  !    "    #    $    %    &    '    (    )    *    +    ,    -    .    /  */
        44,  30,  52,  32,  33,  34,  36,  52,  38,  39,  37,  46,  54,  45,  55,  56,
    /*  0    1    2    3    4    5    6    7    8    9  */
        39,  30,  31,  32,  33,  34,  35,  36,  37,  38,
    /*  :    ;    <    =    >    ?  */
        51,  51,  54,  46,  55,  56,
    /*  @  */
        31,
    /*  A .. Z  */
        4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29,
    /*  [    \    ]    ^    _  */
        47,  49,  48,  35,  45,
    /*  `  */
        53,
    /*  a .. z  */
        4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29,
    /*  {    |    }    ~  */
        47,  49,  48,  53
};
static const bool _tsc_keys_ascii_shift[95] = {
    /*  ' '  !    "    #    $    %    &    '    (    )    *    +    ,    -    .    /  */
        0,   1,   1,   1,   1,   1,   1,   0,   1,   1,   1,   1,   0,   0,   0,   0,
    /*  0 .. 9  */
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    /*  :    ;    <    =    >    ?  */
        1,   0,   1,   0,   1,   1,
    /*  @  */
        1,
    /*  A .. Z  */
        1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
    /*  [    \    ]    ^    _  */
        0,   0,   0,   1,   1,
    /*  `  */
        0,
    /*  a .. z  */
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    /*  {    |    }    ~  */
        1,   1,   1,   1
};

static inline void tsc_keys_emit(uint16_t code, char key, uint8_t mods, bool down) {
    KeyEvent ev;
    ev.code = code;
    ev.key = key;
    ev.mods = mods;
    ev.down = down;
    (void)tsc_channel_try_send_KeyEvent(&_tsc_keys_ch, ev);
}

/* xterm modifier parameter ("1;5" = ctrl): code = 1 + bitmask,
 * bit0 shift, bit1 alt, bit2 ctrl — mapped onto TSC_MOD_*. */
static uint8_t tsc_keys_mods_from_param(const char *params) {
    const char *semi = strchr(params, ';');
    if (!semi) return 0;
    int m = atoi(semi + 1);
    if (m < 1) return 0;
    uint8_t mods = 0;
    if ((m - 1) & 1) mods |= TSC_MOD_SHIFT;
    if ((m - 1) & 2) mods |= TSC_MOD_ALT;
    if ((m - 1) & 4) mods |= TSC_MOD_CTRL;
    return mods;
}

/* Final byte of a CSI sequence: arrows/Home/End/F1-F4 directly, the tilde
 * form for Insert/Delete/PageUp/PageDown/F1-F12. Unknown finals are
 * swallowed (the escape sequence must not leak as printable events). */
static void tsc_keys_csi_final(char final_byte, const char *params) {
    uint8_t mods = tsc_keys_mods_from_param(params);
    uint16_t code = 0;
    switch (final_byte) {
        case 'A': code = KeyCode_ArrowUp;    break;
        case 'B': code = KeyCode_ArrowDown;  break;
        case 'C': code = KeyCode_ArrowRight; break;
        case 'D': code = KeyCode_ArrowLeft;  break;
        case 'H': code = KeyCode_Home;       break;
        case 'F': code = KeyCode_End;        break;
        case 'P': code = KeyCode_F1;         break;
        case 'Q': code = KeyCode_F2;         break;
        case 'R': code = KeyCode_F3;         break;
        case 'S': code = KeyCode_F4;         break;
        case '~': {
            int p = atoi(params);
            switch (p) {
                case 1: case 7: code = KeyCode_Home;      break;
                case 2:         code = KeyCode_Insert;    break;
                case 3:         code = KeyCode_Delete;    break;
                case 4: case 8: code = KeyCode_End;       break;
                case 5:         code = KeyCode_PageUp;    break;
                case 6:         code = KeyCode_PageDown;  break;
                case 11: case 12: case 13: case 14: case 15:
                                code = (uint16_t)(KeyCode_F1 + (p - 11)); break;
                case 17: case 18: case 19: case 20: case 21:
                                code = (uint16_t)(KeyCode_F6 + (p - 17)); break;
                case 23:        code = KeyCode_F11;       break;
                case 24:        code = KeyCode_F12;       break;
                default: return;
            }
            break;
        }
        default: return;
    }
    tsc_keys_emit(code, '\0', mods, true);
}

static void tsc_keys_ground(uint8_t c) {
    if (c == 0x1Bu) { _tsc_keys_state = 1; return; }
    if (c == 0x0Du) { tsc_keys_emit(KeyCode_Enter,      '\0', 0, true); return; }
    if (c == 0x09u) { tsc_keys_emit(KeyCode_Tab,        '\0', 0, true); return; }
    if (c == 0x7Fu) { tsc_keys_emit(KeyCode_Backspace,  '\0', 0, true); return; }
    if (c >= 0x01u && c <= 0x1Au) {
        /* C0 control: Ctrl+letter, 0x01 -> KeyA(4) .. 0x1A -> KeyZ(29).
         * Tab (0x09) and Enter (0x0D) were handled above. */
        tsc_keys_emit((uint16_t)(c + 3u), '\0', TSC_MOD_CTRL, true);
        return;
    }
    if (c >= 0x20u && c <= 0x7Eu) {
        uint8_t idx = (uint8_t)(c - 0x20u);
        tsc_keys_emit(_tsc_keys_ascii_hid[idx], (char)c,
                      _tsc_keys_ascii_shift[idx] ? TSC_MOD_SHIFT : 0u, true);
        return;
    }
    /* 0x00, 0x1C-0x1F, UTF-8 continuation: ignored by this decoder. */
}

/* tsc_keys_feed: decode a raw byte chunk into the event channel. Pure state
 * machine over bytes — the same entry point an embedded UART RX ISR would
 * use if it chose to speak ANSI. */
static void tsc_keys_feed(const uint8_t *buf, size_t n) {
    for (size_t i = 0; i < n; i++) {
        uint8_t c = buf[i];
        switch (_tsc_keys_state) {
        case 1: /* after ESC */
            if (c == '[') {
                _tsc_keys_state = 2;
                _tsc_keys_plen = 0;
                _tsc_keys_params[0] = '\0';
                break;
            }
            if (c == 'O') { _tsc_keys_state = 3; break; }
            /* lone ESC: emit Escape and reprocess this byte on the ground */
            _tsc_keys_state = 0;
            tsc_keys_emit(KeyCode_Escape, '\0', 0, true);
            tsc_keys_ground(c);
            break;
        case 2: /* inside CSI */
            if ((c >= '0' && c <= '9') || c == ';') {
                if (_tsc_keys_plen < sizeof(_tsc_keys_params) - 1) {
                    _tsc_keys_params[_tsc_keys_plen++] = (char)c;
                    _tsc_keys_params[_tsc_keys_plen] = '\0';
                }
                break;
            }
            if (c >= 0x40u && c <= 0x7Eu) {
                _tsc_keys_state = 0;
                tsc_keys_csi_final((char)c, _tsc_keys_params);
                break;
            }
            /* intermediate bytes 0x20-0x2F: ignored */
            break;
        case 3: /* after SS3 */
            _tsc_keys_state = 0;
            if (c == 'P')      tsc_keys_emit(KeyCode_F1, '\0', 0, true);
            else if (c == 'Q') tsc_keys_emit(KeyCode_F2, '\0', 0, true);
            else if (c == 'R') tsc_keys_emit(KeyCode_F3, '\0', 0, true);
            else if (c == 'S') tsc_keys_emit(KeyCode_F4, '\0', 0, true);
            break;
        default: /* ground */
            tsc_keys_ground(c);
            break;
        }
    }
}

/* tsc_keys_raw_mode: switch the terminal to unbuffered, unechoed input.
 * No-op when stdin is not a terminal (pipes, files — the test runner). */
static inline void tsc_keys_raw_mode(bool on) {
#ifdef _WIN32
    HANDLE h = GetStdHandle(STD_INPUT_HANDLE);
    DWORD mode;
    if (h == INVALID_HANDLE_VALUE || !GetConsoleMode(h, &mode)) return;
    if (on) mode &= ~(DWORD)(ENABLE_LINE_INPUT | ENABLE_ECHO_INPUT | ENABLE_PROCESSED_INPUT);
    else    mode |= (DWORD)(ENABLE_LINE_INPUT | ENABLE_ECHO_INPUT | ENABLE_PROCESSED_INPUT);
    SetConsoleMode(h, mode);
#else
    if (!isatty(0)) return;
    struct termios t;
    if (tcgetattr(0, &t) != 0) return;
    if (on) {
        t.c_lflag &= ~(tcflag_t)(ICANON | ECHO | ISIG);
        t.c_cc[VMIN]  = 1;
        t.c_cc[VTIME] = 0;
    } else {
        t.c_lflag |= (tcflag_t)(ICANON | ECHO | ISIG);
    }
    tcsetattr(0, TCSANOW, &t);
#endif
}

/* tsc_keys_events: init the channel, drain stdin to EOF once and decode it.
 * Batch semantics — see the header comment. */
static inline EventReader_KeyEvent tsc_keys_events(void) {
    if (!_tsc_keys_inited) {
        _tsc_keys_inited = true;
        tsc_channel_init_KeyEvent(&_tsc_keys_ch, _tsc_keys_ring_data, TSC_KEYS_EVENT_CAP);
        uint8_t buf[256];
        for (;;) {
#ifdef _WIN32
            int n = _read(0, buf, (unsigned)sizeof buf);
#else
            ssize_t n = read(0, buf, sizeof buf);
#endif
            if (n <= 0) break;
            tsc_keys_feed(buf, (size_t)n);
        }
    }
    EventReader_KeyEvent r;
    r._inner = &_tsc_keys_ch;
    return r;
}

#endif /* !TSC_EMBEDDED && !TSC_WASM */
