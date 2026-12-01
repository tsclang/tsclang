#include "runtime.h"
#include "std/keys.h"

typedef struct { bool has_value; KeyEvent value; } opt_KeyEvent;

void _tsc_main(void) {
    tsc_keys_raw_mode(true);
    const EventReader_KeyEvent events = tsc_keys_events();
    int32_t count = 0;
    while (count < 3) {
        opt_KeyEvent ev = tsc_event_poll_KeyEvent(&events);
        if (ev.has_value) {
            count = count + 1;
            if (ev.value.code == KeyCode_KeyA) {
                tsc_out_str("KeyA, char: ");
                tsc_out_ch(ev.value.key);
                tsc_out_ch('\n');
            } else if (ev.value.code == KeyCode_ArrowUp) {
                tsc_out_str("ArrowUp, no char\n");
            } else if (ev.value.code == KeyCode_KeyC && (ev.value.mods & 1) != 0) {
                tsc_out_str("Ctrl+C\n");
            }
        }
    }
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
