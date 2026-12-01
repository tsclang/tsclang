#include "runtime.h"

typedef struct { double x; double y; } Point;

int main(void) {
    TSC_INIT();
    Point p = {0};
    p.x = 1.0;
    p.y = 2.0;
    tsc_out_f64((double)(p.x));
    tsc_out_ch('\n');
    return 0;
}
