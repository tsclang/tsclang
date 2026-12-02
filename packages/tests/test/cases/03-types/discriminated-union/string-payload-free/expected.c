#include "runtime.h"

typedef enum { Ev_log, Ev_num } Ev_tag;
static const char *Ev_tag_values[] = { "log", "num" };
typedef struct { Ev_tag kind; union { String msg; int32_t n; }; } Ev;

static void Ev_free(Ev *self) {
    if (!self) return;
    switch (self->kind) {
        case Ev_log: tsc_string_release(self->msg); break;
        default: break;
    }
}

int main(void) {
    TSC_INIT();
    Ev e = { .kind = Ev_log, .msg = STR_LIT("hello") };
    if (e.kind == Ev_log) {
        tsc_out_string(e.msg);
        tsc_out_ch('\n');
    }
    Ev_free(&e);
    return 0;
}
