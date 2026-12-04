#include "runtime.h"

static int32_t v = 0;

int32_t make(void) {
    return 42;
}

int32_t get(void) {
    return v;
}

void _tsc_main(void) {
    tsc_out_i32(get());
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    v = make();
    _tsc_main();
    return 0;
}
