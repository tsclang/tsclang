#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t sum = 0;
    int32_t i = 0;
    while (i < 3) {
        i++;
        int32_t j = 0;
        while (j < 3) {
            j++;
            if (j == 2) {
                goto outer_continue;
            }
            sum = (int32_t)((uint32_t)sum + (uint32_t)1);
        }
        outer_continue:;
    }
    tsc_out_i32(sum);
    tsc_out_ch('\n');
    return 0;
}
