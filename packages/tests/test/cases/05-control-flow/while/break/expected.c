#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t i = 0;
    while (true) {
        if (i == 2) {
            break;
        }
        tsc_out_i32(i);
        tsc_out_ch('\n');
        i++;
    }
    return 0;
}
