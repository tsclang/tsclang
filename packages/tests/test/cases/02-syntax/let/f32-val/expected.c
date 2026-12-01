#include "runtime.h"

int main(void) {
    TSC_INIT();
    float x = 3.14f;
    tsc_out_f64((double)x);
    tsc_out_ch('\n');
    return 0;
}
