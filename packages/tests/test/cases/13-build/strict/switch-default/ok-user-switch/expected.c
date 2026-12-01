#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 1;
    switch (x) {
        case 1:
            tsc_out_f64(1.0);
            tsc_out_ch('\n');
            break;
        case 2:
            tsc_out_f64(2.0);
            tsc_out_ch('\n');
            break;
        default: break;
    }
    return 0;
}
