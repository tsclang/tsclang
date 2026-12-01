#include "runtime.h"

static int32_t counter = 0;

void increment(void) {
    counter++;
}

int main(void) {
    TSC_INIT();
    increment();
    increment();
    increment();
    tsc_out_i32(counter);
    tsc_out_ch('\n');
    return 0;
}
