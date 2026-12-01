#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 10;
    {
        int32_t *ptr = &x;
        tsc_out_i32(*ptr);
        tsc_out_ch('\n');
    }
    return 0;
}
