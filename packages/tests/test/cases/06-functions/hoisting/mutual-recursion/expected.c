#include "runtime.h"

bool isEven_f64(double n);

bool isOdd_f64(double n) {
    if (n == 0) {
        return false;
    }
    return isEven_f64(n - 1);
}

bool isEven_f64(double n) {
    if (n == 0) {
        return true;
    }
    return isOdd_f64(n - 1);
}

int main(void) {
    TSC_INIT();
    tsc_out_bool(isEven_f64(10));
    tsc_out_ch('\n');
    tsc_out_bool(isOdd_f64(7));
    tsc_out_ch('\n');
    return 0;
}
