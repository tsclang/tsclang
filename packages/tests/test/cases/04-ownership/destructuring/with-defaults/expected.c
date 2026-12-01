#include "runtime.h"

int main(void) {
    TSC_INIT();
    const double _obj_x = 10;
    const double _obj_y = 0;
    const double x = _obj_x;
    const double y = (_obj_y != 0) ? _obj_y : 5;
    tsc_out_f64((double)(x));
    tsc_out_ch('\n');
    tsc_out_f64((double)(y));
    tsc_out_ch('\n');
    return 0;
}
