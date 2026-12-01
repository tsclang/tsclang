#include "runtime.h"

typedef struct { double x; double y; } Point;

static Point Point_new(double x, double y) {
    Point self = {0};
    self.x = x;
    self.y = y;
    return self;
}

int main(void) {
    TSC_INIT();
    Point p = Point_new(3.0, 4.0);
    tsc_out_f64((double)(p.x));
    tsc_out_ch('\n');
    tsc_out_f64((double)(p.y));
    tsc_out_ch('\n');
    return 0;
}
