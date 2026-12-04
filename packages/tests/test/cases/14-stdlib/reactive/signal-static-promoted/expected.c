#include "runtime.h"
#include "std/reactive.h"

typedef struct { int32_t _value; void (**_effects)(void); size_t _effect_count; int32_t (*_compute)(void); } Signal_i32;

static Signal_i32 count = {0};

void bump(void) {
    tsc_signal_set_i32(&count, tsc_signal_get_i32(&count) + 1);
}

void _tsc_main(void) {
    bump();
    tsc_out_i32(tsc_signal_get_i32(&count));
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    count = (Signal_i32)tsc_signal_create_i32(0);
    _tsc_main();
    return 0;
}
