#include "runtime.h"

int main(void) {
    TSC_INIT();
    float x = 5.0f;
    float y = 3.0f;
    float a = (float)(((int32_t)(x)) & ((int32_t)(y)));
    tsc_out_f64((double)a);
    tsc_out_ch('\n');
    return 0;
}
