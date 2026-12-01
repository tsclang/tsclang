#include "runtime.h"

int main(void) {
    TSC_INIT();
    double _min_0 = 3;
    if (1 < _min_0) _min_0 = 1;
    if (4 < _min_0) _min_0 = 4;
    if (1 < _min_0) _min_0 = 1;
    tsc_out_f64((double)(_min_0));
    tsc_out_ch('\n');
    double _max_1 = 3;
    if (1 > _max_1) _max_1 = 1;
    if (4 > _max_1) _max_1 = 4;
    if (1 > _max_1) _max_1 = 1;
    tsc_out_f64((double)(_max_1));
    tsc_out_ch('\n');
    tsc_out_f64((double)(5));
    tsc_out_ch('\n');
    tsc_out_f64((double)(5));
    tsc_out_ch('\n');
    double _min_2 = 3.0;
    if (1.0 < _min_2) _min_2 = 1.0;
    if (4.0 < _min_2) _min_2 = 4.0;
    tsc_out_f64((double)(_min_2));
    tsc_out_ch('\n');
    double _max_3 = 3.0;
    if (1.0 > _max_3) _max_3 = 1.0;
    if (4.0 > _max_3) _max_3 = 4.0;
    tsc_out_f64((double)(_max_3));
    tsc_out_ch('\n');
    return 0;
}
