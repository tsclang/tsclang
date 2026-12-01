#include "runtime.h"

static int32_t count = 0;

void inc(void) {
    count = count + 1;
}

int main(void) {
    TSC_INIT();
    inc();
    inc();
    tsc_out_i32(count);
    tsc_out_ch('\n');
    return 0;
}
