#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t i = 0;
    while (i < 2) {
        int32_t j = 0;
        while (j < 2) {
            tsc_out_i32(i);
            tsc_out_ch(' ');
            tsc_out_i32(j);
            tsc_out_ch('\n');
            j++;
        }
        i++;
    }
    return 0;
}
