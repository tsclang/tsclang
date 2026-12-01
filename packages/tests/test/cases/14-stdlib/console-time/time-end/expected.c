#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_console_time(STR_LIT("op"));
    int32_t x = 0;
    for (int32_t i = 0; i < 1000; i++) {
        x = (int32_t)((uint32_t)x + (uint32_t)i);
    }
    tsc_console_time_end(STR_LIT("op"));
    tsc_out_i32(x);
    tsc_out_ch('\n');
    return 0;
}
