#include "runtime.h"

double f(void) {
    void * x = 0;
    x = NULL;
    x = NULL;
    return 1.5;
}

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(f()));
    tsc_out_ch('\n');
    return 0;
}
