#include "runtime.h"
#include "std/keys.h"

typedef struct { bool has_value; KeyEvent value; } opt_KeyEvent;

void _tsc_main(void) {
    tsc_keys_raw_mode(true);
    const EventReader_KeyEvent events = tsc_keys_events();
    int32_t count = 0;
    while (count < 4) {
        opt_KeyEvent ev = tsc_event_poll_KeyEvent(&events);
        if (ev.has_value) {
            count = count + 1;
            tsc_out_u32((unsigned)ev.value.code);
            tsc_out_ch(' ');
            tsc_out_u32((unsigned)ev.value.mods);
            tsc_out_ch('\n');
        }
    }
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
