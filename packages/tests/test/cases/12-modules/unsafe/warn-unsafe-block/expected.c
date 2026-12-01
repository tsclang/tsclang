#include "runtime.h"

void run(void) {
    int32_t x = 42;
    {
        x = x + 1;
    }
    tsc_out_i32(x);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    run();
    return 0;
}
