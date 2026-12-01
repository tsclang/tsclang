#include "runtime.h"

int main(void) {
    TSC_INIT();
    double cafu00e9 = 5.0;
    tsc_out_f64((double)(cafu00e9));
    tsc_out_ch('\n');
    return 0;
}
