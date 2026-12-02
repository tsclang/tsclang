#include "runtime.h"

typedef enum { Shape_circle, Shape_rect } Shape_tag;
static const char *Shape_tag_values[] = { "circle", "rect" };
typedef struct { Shape_tag kind; union { double r; double w; double h; }; } Shape;

int main(void) {
    TSC_INIT();
    Shape s = { .kind = Shape_circle, .r = 2.5 };
    if (s.kind == Shape_circle) {
        tsc_out_f64((double)(s.r));
        tsc_out_ch('\n');
    } else {
        tsc_out_f64((double)(s.w + s.h));
        tsc_out_ch('\n');
    }
    return 0;
}
