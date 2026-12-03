#include "runtime.h"

typedef struct { String name; } Inner;
typedef enum { Ev_err, Ev_ok } Ev_tag;
static const char *Ev_tag_values[] = { "err", "ok" };
typedef struct { Ev_tag kind; union { Inner inner; int32_t code; }; } Ev;

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

static void Ev_free(Ev *self) {
    if (!self) return;
    switch (self->kind) {
        case Ev_err: Inner_free(&self->inner); break;
        default: break;
    }
}

int main(void) {
    TSC_INIT();
    Ev e = { .kind = Ev_err, .inner = { .name = STR_LIT("boom") } };
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    if (e.kind == Ev_err) {
        tsc_out_string(e.inner.name);
        tsc_out_ch('\n');
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    Ev_free(&e);
    return 0;
}
