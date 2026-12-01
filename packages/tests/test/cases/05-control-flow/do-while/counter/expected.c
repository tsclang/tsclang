#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t i = 0;
    do {
        tsc_out_i32(i);
        tsc_out_ch('\n');
        i++;
    } while (i < 3);
    return 0;
}
