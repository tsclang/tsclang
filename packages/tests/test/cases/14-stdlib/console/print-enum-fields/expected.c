#include "runtime.h"

typedef enum { Color_Red = 0, Color_Blue = 1 } Color;
static const char *Color_strings[] = { "red", "blue" };
typedef enum { Dir_North = 0, Dir_West = 3 } Dir;
static const Dir Dir_values[] = { Dir_North, Dir_West };
static const char *Dir_toString(Dir v) {
    switch (v) {
        case Dir_North: return "North";
        case Dir_West: return "West";
        default: return "unknown";
    }
}
typedef struct { Color c; Dir d; } _anon_0;

int main(void) {
    TSC_INIT();
    _anon_0 o = {.c = Color_Blue, .d = Dir_West};
    tsc_out_str("{ ");
    tsc_out_str("c: ");
    tsc_out_ch('\'');
    tsc_out_str(Color_strings[(int)(o.c)]);
    tsc_out_ch('\'');
    tsc_out_str(", d: ");
    tsc_out_i32((int32_t)o.d);
    tsc_out_str(" }");
    tsc_out_ch('\n');
    return 0;
}
